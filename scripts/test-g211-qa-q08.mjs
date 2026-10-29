// Replay the complete captured SSE transcript through the real relay, mirror, chat gates and UI controls.
import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
import {StateSseBroker} from '../ops/ro-stack/state-sse.mjs';
import {createPushReadModel, createConnectionChatCache, restrictChatCapability} from '../ops/ro-stack/dashboard-push-read-model.mjs';
import {publicChatCapability, partyChatCapability, whisperChatCapability, globalChatCapability, guildChatCapability} from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import {FakeTransport} from './g211-notify-fixtures.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const fixture = name => readFileSync(new URL('./fixtures/qa-q08-run2/' + name, import.meta.url));
const transcript = Buffer.concat([fixture('pushes-1.jsonl'), fixture('pushes-2.jsonl')]);
const records = transcript.toString('utf8').trimEnd().split('\n').map(JSON.parse);
const social = JSON.parse(fixture('social.json'));
const account = {accountId: 2000186, characterId: 150124, characterName: 'G257Recv2220'};
const ast = path => ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const server = ast('ops/ro-stack/dashboard.mjs'), app = ast('ops/ro-stack/dashboard/app.js');
const functions = (tree, names) => tree.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text)).map(node => node.getText(tree)).join('\n');
// AST selects executable production wiring, never a substitute implementation or a source-text assertion.
const cacheDeclaration = server.statements.find(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(server) === 'connectionChatCache')).getText(server);
const relayListener = server.statements.filter(node => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && node.expression.expression.getText(server) === 'stateSseBroker.relay?.onEvent').map(node => node.getText(server)).join('\n');
let auxiliary;
function visit(node) {
  if (ts.isForOfStatement(node) && ts.isArrayLiteralExpression(node.expression) && node.expression.elements.map(e => e.text).join(',') === 'social,gameplay,voice,service,mail,diary') auxiliary = node.getText(app);
  ts.forEachChild(node, visit);
}
visit(app);

async function rig(stateOverrides = {}) {
  let now = records[0].ms, entryReads = 0, stateReads = 0, httpReads = 0;
  const transport = new FakeTransport(), relay = new PaNotifyRelay({transport, clock: () => now});
  const broker = new StateSseBroker({relay, clock: () => now, loadState: async () => {stateReads++; throw new Error('UNEXPECTED_STATE_READ');}});
  const model = createPushReadModel({mirror: id => broker.live.mirror(id)});
  const ctx = vm.createContext({createConnectionChatCache, restrictChatCapability, publicChatCapability, partyChatCapability,
    whisperChatCapability, globalChatCapability, guildChatCapability, pushReadModel: model, stateSseBroker: broker,
    sessionCapabilities: {accept() {}}, connectionObservationCache: {accept() {}}, combatSseBroker: {publish() {}},
    // Admission is a precondition, not a claim that run2 captured agentEnabled. Negative cases vary it explicitly.
    readAgentStateRow: async () => {entryReads++; return {accountId: account.accountId, charId: account.characterId,
      controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 2211, ...stateOverrides};},
    readPersistentAgentLiveStatusView: async () => {entryReads++; return {fresh: false, resident: false};},
    emotionCapability: () => false,
    voiceMessages: {outbound: () => false, config: {maxDurationMs: 15000, audioBitsPerSecond: 32000, stopLeadMs: 300, maxBytes: 120000}},
  });
  vm.runInContext(cacheDeclaration + '\n' + functions(server, ['pushedChatCapabilities']) + '\n' + relayListener + '\nglobalThis.cache = connectionChatCache;', ctx);
  await ctx.cache.connect(account);
  ctx.cache.claim(account);
  const els = new Map();
  const $ = id => {
    if (!els.has(id)) els.set(id, {disabled: true, textContent: '', classList: {contains: () => false}});
    return els.get(id);
  };
  const listeners = new Map(), applied = [], errors = [];
  const stream = {addEventListener: (type, fn) => listeners.set(type, fn)};
  const browser = vm.createContext({setTimeout, clearTimeout, AbortController, console: {error: (...args) => errors.push(args)}, $, stream, stateStream: stream,
    stateStreamSession: {isTaken: () => false}, seen() {}, renderSocialDelta() {}, renderEventDelta() {},
    window: {dispatchEvent() {}}, CustomEvent: class {},
    api: async () => {httpReads++; return structuredClone(social);},
    currentWebInterest: () => 'COMBAT_PAGE', ObservationInterest: {NO_WEB: 'NO_WEB'},
    captureClassicAccountScope: () => ({isCurrent: () => true}),
  });
  vm.runInContext(`let authenticated=true,currentCharacterName=${JSON.stringify(account.characterName)},chatReady=false,chatTransportReady=false,chatCapabilities=null,
    currentChatSendChannel='public',socialLoadActive=false,socialCursor=null,lastState={character:{charId:${account.characterId}},derived:{}};`, browser);
  vm.runInContext(read('ops/ro-stack/dashboard/state-delta.js'), browser);
  vm.runInContext(read('ops/ro-stack/dashboard/chat-channels.js'), browser);
  vm.runInContext(functions(app, ['loadSocialOnce']) + '\n' + auxiliary, browser);
  browser.applyPushed = partial => {
    browser.partial = partial;
    vm.runInContext('lastState={...lastState,...partial,character:{...lastState.character,...partial.character},derived:{...lastState.derived,...partial.derived}};', browser);
    applied.push(partial);
  };
  const client = browser.StateDelta.createDeltaClient({getState: () => vm.runInContext('lastState', browser),
    apply: browser.applyPushed, fullState: browser.applyPushed, reconnect: () => assert.fail('unexpected gap/resubscribe')});
  const receive = (type, payload) => {
    if (['full','delta','gone','resync','patch','heartbeat','itemfacts'].includes(type)) client.handle(type, payload);
    else listeners.get(type)?.({data: JSON.stringify(payload)});
  };
  let wireFrames = 0;
  const response = {writeHead() {}, once() {}, end() {}, write(text) {
    for (const block of text.split('\n\n')) {
      const type = block.match(/^event: (.+)$/m)?.[1], data = block.match(/^data: (.+)$/m)?.[1];
      if (type && data) {wireFrames++; receive(type, JSON.parse(data));}
    }
    return true;
  }};
  broker.applySettings({delta: true});
  broker.subscribe({response, accountId: account.accountId, characterId: account.characterId, optIn: true, token: 'qa-q08-replay'});
  transport.up(true);
  await vm.runInContext('loadSocialOnce()', browser);
  const feed = row => {
    now = row.ms;
    // These three are Dashboard/SSE envelopes, not Native hub frames. Keep their recorded positions in the sequence.
    if (['heartbeat','itemfacts','patch'].includes(row.event)) receive(row.event, row.payload);
    else transport.emit(structuredClone(row.payload));
  };
  return {broker, relay, model, cache: ctx.cache, browser, $, applied, errors, feed, receive,
    counts: () => ({entryReads, stateReads, httpReads, wireFrames}),
    ready: () => !$('#chatInput').disabled && !$('#chatSend').disabled,
    close() {for (const viewer of [...broker.viewers]) broker.close(viewer); relay.stop();},
  };
}

test('Q08 run2: social offline then original full/delta sequence converges through gate, SSE and DOM without a reread', async () => {
  assert.equal(createHash('sha256').update(transcript).digest('hex'), '017515b23376c24c6863cda01e6ebfb10e41021e6abba2ad80a8d03a17a341da');
  assert.equal(records.length, 2361);
  const h = await rig();
  try {
    assert.equal(h.ready(), false);
    assert.match(h.$('#chatStatus').textContent, /角色目前不在線上/);
    const missed = [], fulls = [];
    for (const row of records) {
      h.feed(row);
      if (row.event === 'full') {
        fulls.push(row.payload.seq);
        const gate = await h.cache.read(account);
        assert.equal(gate.outbound, true, `server gate after seq ${row.payload.seq}`);
        if (!h.ready()) missed.push(row.payload.seq);
      }
    }
    assert.deepEqual(fulls, [2041,2044,2860,3893,3896,3904]);
    assert.deepEqual(missed, [], 'full reached mirror and server gate, but chat capability never reached the controls');
    assert.equal(h.ready(), true);
    assert.deepEqual(h.errors, []);
    assert.deepEqual({...h.counts(), wireFrames: 0}, {entryReads: 2, stateReads: 0, httpReads: 1, wireFrames: 0});
    assert.ok(h.applied.length > 1800, 'real StateDelta apply consumed the recorded state updates');
    console.log('Q08 replay', JSON.stringify({records: records.length, applied: h.applied.length, ...h.counts()}));
  } finally {h.close();}
});

for (const [name, fields, reason] of [
  ['resident false', {resident: false}, 'CHAT_CHARACTER_OFFLINE'],
  ['control owner revoked', {owner: 'NONE'}, 'CAPABILITY_NOT_NATIVE'],
  ['ownership revoked', {own: 'NONE'}, 'CAPABILITY_NOT_NATIVE'],
  ['invalid revision', {rev: -1}, 'CHAT_REVISION_UNAVAILABLE'],
]) test(`Q08 reverse: ${name} disables both gate and controls`, async () => {
  const h = await rig();
  try {
    for (const row of records.slice(0, 4)) h.feed(row);
    assert.equal(h.ready(), true);
    h.feed({event: 'delta', ms: records[2].ms + 1, payload: {v: 1, t: 'delta', cid: account.characterId,
      epoch: records[0].payload.epoch, seq: 2043, ts: records[2].ms + 1, f: fields}});
    const gate = await h.cache.read(account);
    assert.equal(gate.outbound, false);
    assert.equal(gate.reason, reason);
    assert.equal(h.ready(), false);
    assert.deepEqual(h.errors, []);
    assert.equal(h.counts().httpReads, 1);
    assert.equal(h.counts().entryReads, 2);
  } finally {h.close();}
});

test('Q08 reverse: Native social revocation reaches controls and a grant cannot bypass disabled agent gate', async () => {
  for (const agentEnabled of [true, false]) {
    const h = await rig({agentEnabled});
    try {
      for (const row of records.slice(0, 4)) h.feed(row);
      assert.equal(h.ready(), agentEnabled);
      h.feed({event: 'social', ms: records[2].ms + 1, payload: {v: 1, t: 'social', cid: account.characterId,
        epoch: records[0].payload.epoch, capabilities: {publicText: {outbound: false, inbound: true, reason: 'CHAT_MUTED_BY_NATIVE_POLICY'}}}});
      assert.equal((await h.cache.read(account)).outbound, false);
      assert.equal(h.ready(), false);
      h.feed({event: 'social', ms: records[2].ms + 2, payload: {v: 1, t: 'social', cid: account.characterId,
        epoch: records[0].payload.epoch, capabilities: {publicText: {outbound: true, inbound: true, reason: null}}}});
      assert.equal((await h.cache.read(account)).outbound, agentEnabled);
      assert.equal(h.ready(), agentEnabled, 'pushed grant cannot replace the existing enabled/ownership/residency gate');
      assert.deepEqual(h.errors, []);
    } finally {h.close();}
  }
});

test('Q08 reverse: gone closes chat without a reread; another character cannot revoke this one', async () => {
  const h = await rig();
  try {
    for (const row of records.slice(0, 4)) h.feed(row);
    assert.equal(h.ready(), true);
    h.receive('social', {characterId: 999, capabilities: {publicText: {outbound: false, inbound: true}}});
    assert.equal(h.ready(), true);
    h.feed({event: 'gone', ms: records[2].ms + 1, payload: {v: 1, t: 'gone', cid: account.characterId,
      epoch: records[0].payload.epoch, seq: 2043, r: 'NOT_RESIDENT'}});
    assert.equal((await h.cache.read(account)).outbound, false);
    assert.equal(h.ready(), false);
    assert.equal(h.counts().httpReads, 1);
  } finally {h.close();}
});
