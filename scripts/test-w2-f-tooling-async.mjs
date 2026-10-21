import test from 'node:test';
import assert from 'node:assert/strict';
import {runProtocolDefinition, mockProtocolAdapter} from '../ops/ro-stack/tests/player-tooling/lib/protocol-check.mjs';

const sourceText = `const api = async url => { const {requestJson} = await import('/http-read.mjs'); return requestJson(fetch, url); };
let decoration = null;
async function hydrate() { try { decoration = await api('/api/decoration'); } catch {} }
async function enter() { await api('/api/entry'); void hydrate(); }`;
const action = {id: 'fixture', sourceHash: 'fixture', kind: 'request'};
const definition = {actionId: action.id, sourceHash: action.sourceHash, name: 'detached decoration',
  declarations: ['enter', 'hydrate'], settleFunctions: ['hydrate'], executeExpression: 'enter()',
  exchanges: ['/api/entry', '/api/decoration'].map(url => ({request: {url, method: 'GET', body: null}, response: {url}})),
  stateChecks: [{expression: 'decoration.url', equals: '/api/decoration'}]};
test('protocol waits for observed detached client work without dropping exchanges or replacing real transport', async () => {
  const result = await runProtocolDefinition({action, definition, sourceText, adapter: mockProtocolAdapter(definition)});
  assert.equal(result.result, 'SOURCE_PROTOCOL_PASS', result.reason);
  assert.deepEqual(result.assertions, {request: 2, response: 2, state: 1, event: false, localOnly: false});
});
test('observed detached work still rejects wrong content and missing requests', async () => {
  const wrong = await runProtocolDefinition({action, definition, sourceText,
    adapter: {request: async (_request, {index}) => ({body: index ? {url: 'wrong'} : {url: '/api/entry'}})}});
  assert.equal(wrong.result, 'FAIL');
  assert.equal(wrong.reason, 'RESPONSE_CONTENT_MISMATCH');
  const missing = await runProtocolDefinition({action, definition,
    sourceText: sourceText.replace('void hydrate();', ''), adapter: mockProtocolAdapter(definition)});
  assert.equal(missing.result, 'FAIL');
  assert.equal(missing.reason, 'REQUEST_SEQUENCE_INCOMPLETE');
});
test('unresponsive observed work retains the existing protocol deadline', async () => {
  const base = mockProtocolAdapter(definition);
  const result = await runProtocolDefinition({action, definition, sourceText, timeoutMs: 30,
    adapter: {request: (request, context) => context.index ? new Promise((_, reject) => {
      if (context.signal.aborted) reject(Error('cancelled'));
      else context.signal.addEventListener('abort', () => reject(Error('cancelled')), {once: true});
    }) : base.request(request, context)}});
  assert.equal(result.result, 'FAIL');
  assert.equal(result.reason, 'PROTOCOL_TIMEOUT');
});
