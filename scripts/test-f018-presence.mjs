import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
import {join, dirname} from 'node:path';
import * as observation from '../ops/ro-stack/web-observation.mjs';
import {StateSseBroker} from '../ops/ro-stack/state-sse.mjs';
import {nativeTestRelay} from './g211-notify-fixtures.mjs';

const ts = createRequire(import.meta.url)('typescript');
const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const ast = ts.createSourceFile('dashboard.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const functions = new Set(['validWebViewerId', 'webPresenceMarkerPath', 'observationInterestFromInput', 'applyWebPresenceUpdate', 'updateWebPresence', 'webPresenceSummary']);
const variables = new Set(['webViewerRegistry', 'webPresenceMarkerState', 'webPresenceUpdateLocks', 'webPresenceMetrics']);

function rig() {
  let now = 100_000, writes = 0, removals = 0, queryWrites = 0;
  const relay = nativeTestRelay();
  const broker = new StateSseBroker({relay, clock: () => now, loadState: async () => {throw Error('unexpected SQL/state load');}});
  broker.applySettings({delta: true});
  const context = vm.createContext({...observation, URLSearchParams, Map, Set, Promise, Object, Number, String,
    Date: class extends Date {static now() {return now;}},
    stateSseBroker: broker, instancesRoot: 'fixture', instanceId: id => 'player_' + id, join, dirname,
    webViewerLeaseMs: observation.OBSERVATION_POLICY.leaseMs,
    webPresenceMarkerRefreshMs: observation.OBSERVATION_POLICY.markerRefreshMs,
    combatSseBroker: {disconnect() {}}, console,
    mkdir: async () => {}, writeJsonAtomic: async () => {writes++;}, unlink: async () => {removals++;},
    HttpError: class extends Error {constructor(status, message) {super(message); this.status = status;}}});
  let heartbeat;
  for (const statement of ast.statements) {
    if (ts.isVariableStatement(statement)) for (const declaration of statement.declarationList.declarations) {
      const name = declaration.name.getText(ast);
      if (variables.has(name)) vm.runInContext(`const ${declaration.getText(ast)};`, context);
      if (name === 'stateSseBroker') {
        const callback = declaration.initializer.arguments[0].properties.find(p => p.name?.getText(ast) === 'onViewerHeartbeat');
        heartbeat = callback ? vm.runInContext(`(${callback.initializer.getText(ast)})`, context) : () => {};
      }
    }
    if (ts.isFunctionDeclaration(statement) && functions.has(statement.name.text)) vm.runInContext(statement.getText(ast), context);
  }
  const api = vm.runInContext('({updateWebPresence, webPresenceSummary, registry: webViewerRegistry})', context);
  let route;
  const visit = node => {
    if (ts.isIfStatement(node) && node.expression.getText(ast).includes("url.pathname === '/api/web-presence'")) route = node.getText(ast);
    ts.forEachChild(node, visit);
  };
  visit(ast);
  api.post = vm.runInContext(`async (account, body, token) => {
    const url = new URL('http://fixture/api/web-presence'), response = {},
      request = {method: 'POST', headers: {'x-state-token': token}},
      requestBody = async () => body, json = (_response, status, body) => ({status, body});
    ${route}
  }`, Object.assign(context, {URL}));
  const account = {accountId: 1, characterId: 7};
  function connect({token = 'f018-token-0001', presenceId = 'viewer-0001', interest = 'COMBAT_PAGE'} = {}) {
    const response = new EventEmitter();
    response.writeHead = () => response;
    response.write = () => true;
    response.end = () => {response.writableEnded = true;};
    const accepted = broker.subscribe({response, ...account, optIn: true, token, presenceId, query: 'interest=' + interest});
    const viewer = [...broker.viewers].find(v => v.token === token);
    if (viewer) {
      let query = viewer.query;
      Object.defineProperty(viewer, 'query', {get: () => query, set: value => {queryWrites++; query = value;}, configurable: true});
    }
    return {response, viewer, accepted};
  }
  return {broker, account, api, connect,
    async heartbeat(viewer) {now += 10_000; heartbeat(viewer); await Promise.resolve(); await Promise.resolve();},
    counts: () => ({writes, removals, queryWrites}),
    reset() {writes = removals = queryWrites = 0;},
    close() {for (const v of [...broker.viewers]) broker.close(v); relay.stop();}};
}

test('F018 heartbeat and unchanged interest perform zero filesystem or interest writes', {timeout: 10000}, async () => {
  const h = rig();
  try {
    const {viewer} = h.connect();
    await h.api.updateWebPresence(h.account, viewer.presenceId, 'COMBAT_PAGE', viewer.token);
    h.reset();
    for (let n = 0; n < 20; n++) {
      await h.heartbeat(viewer);
      await h.api.updateWebPresence(h.account, viewer.presenceId, 'COMBAT_PAGE', viewer.token);
    }
    assert.deepEqual(h.counts(), {writes: 0, removals: 0, queryWrites: 0}, 'heartbeat/unchanged interest must have zero I/O');
    assert.equal(h.api.webPresenceSummary().viewers, 1, 'a healthy SSE never expires its viewer');
    await h.api.updateWebPresence(h.account, viewer.presenceId, 'QUEST_PAGE', viewer.token);
    await h.api.updateWebPresence(h.account, viewer.presenceId, 'QUEST_PAGE', viewer.token);
    assert.deepEqual(h.counts(), {writes: 0, removals: 0, queryWrites: 1}, 'one interest transition writes only the live viewer once');
    assert.equal(h.api.registry.demand(7).highestInterest, 'QUEST_PAGE');
    console.log('F018 measured: heartbeats=20 unchanged=20 filesystemWrites=0 interestTransitions=1');
  } finally {h.close();}
});

test('F018 presence is exactly the admitted SSE lifetime, including replacement and late requests', {timeout: 10000}, async () => {
  const h = rig();
  try {
    await h.api.updateWebPresence(h.account, 'viewer-0001', 'COMBAT_PAGE', 'f018-token-0001');
    assert.equal(h.api.webPresenceSummary().viewers, 0, 'POST alone cannot create a watcher');
    const first = h.connect({interest: 'INVENTORY_PAGE'});
    assert.equal(h.api.registry.demand(7).highestInterest, 'INVENTORY_PAGE', 'connect query establishes initial interest');
    const initialQuery = first.viewer.query;
    await h.api.post(h.account, {viewerId: first.viewer.presenceId, interest: 'NO_WEB'}, first.viewer.token);
    assert.equal(h.api.webPresenceSummary().viewers, 1, 'NO_WEB cannot end a live SSE lifetime');
    assert.equal(first.viewer.query, initialQuery, 'NO_WEB does not change the live query');
    assert.equal(h.api.registry.demand(7).highestInterest, 'INVENTORY_PAGE');
    const next = h.connect({token: 'f018-token-0002', interest: 'QUEST_PAGE'});
    assert.equal(h.api.webPresenceSummary().viewers, 1, 'replacement is one watcher, never two');
    for (const token of [first.viewer.token, '', undefined]) {
      const reply = await h.api.post(h.account, {viewerId: next.viewer.presenceId, interest: 'COMBAT_PAGE'}, token);
      assert.equal(reply.status, 200);
      assert.equal(h.api.registry.demand(7).highestInterest, 'QUEST_PAGE', 'old or absent route token cannot change replacement');
    }
    await h.api.post(h.account, {viewerId: next.viewer.presenceId, interest: 'SOCIAL_PAGE'}, next.viewer.token);
    assert.equal(h.api.registry.demand(7).highestInterest, 'SOCIAL_PAGE', 'current token changes route interest');
    first.response.emit('close');
    assert.equal(h.api.registry.demand(7).highestInterest, 'SOCIAL_PAGE', 'old token and old close cannot change replacement');
    next.response.emit('close');
    assert.equal(h.api.webPresenceSummary().viewers, 0, 'SSE close removes presence synchronously');
    await h.api.updateWebPresence(h.account, next.viewer.presenceId, 'COMBAT_PAGE', next.viewer.token);
    assert.equal(h.api.webPresenceSummary().viewers, 0, 'late POST cannot resurrect closed presence');
    const hidden = h.connect({token: 'f018-hidden-token', interest: 'NO_WEB'});
    assert.equal(h.api.registry.demand(7).highestInterest, 'HIDDEN', 'connected NO_WEB interest is hidden, not absent');
    hidden.response.emit('close');
    for (const close of ['error', 'logout', 'backpressure', 'disabled']) {
      const current = h.connect({token: 'f018-' + close + '-token'});
      assert.equal(h.api.webPresenceSummary().viewers, 1);
      if (close === 'error') current.response.emit('error', Error('closed'));
      if (close === 'logout') {current.viewer.sessionHash = 'session'; h.broker.closeSession('session');}
      if (close === 'backpressure') {current.response.writableLength = h.broker.maximumViewerBufferBytes; h.broker.write(current.viewer, 'overflow');}
      if (close === 'disabled') h.broker.applySettings({enabled: false});
      assert.equal(h.api.webPresenceSummary().viewers, 0, close + ' ends presence');
    }
    const rejected = h.connect();
    assert.equal(rejected.accepted, false);
    assert.equal(h.api.webPresenceSummary().viewers, 0, 'rejected connect cannot create presence');
    assert.equal(h.counts().writes, 0, 'no presence marker files exist');
  } finally {h.close();}
});
