import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const app = (await readFile('ops/ro-stack/dashboard/app.js', 'utf8')).replace(/\r\n/g, '\n');

function balanced(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}' && --depth === 0) return i + 1;
  }
  throw new Error('UNBALANCED');
}
function functionSource(name) {
  const start = app.search(new RegExp('(?:async )?function ' + name + '\\('));
  assert.ok(start >= 0, 'missing function ' + name);
  const open = app.indexOf('{', app.indexOf(')', start));
  return app.slice(start, balanced(app, open));
}
function submitSource() {
  const marker = "$('#chatForm').onsubmit = ";
  const start = app.indexOf(marker);
  assert.ok(start >= 0, 'missing chat submit handler');
  const open = app.indexOf('{', app.indexOf('=>', start));
  return app.slice(start + marker.length, balanced(app, open));
}

function element(extra = {}) {
  return { disabled: false, textContent: '', value: '', placeholder: '', hidden: false,
    classList: { contains: () => false }, focus() { this.focused = true; },
    querySelector: () => null, append() {}, scrollTop: 0, scrollHeight: 0, ...extra };
}

function harness({ authenticated = true, name = 'Tester', gameHidden = false } = {}) {
  const els = {};
  for (const id of ['#chatInput', '#chatSend', '#emotionToggle', '#voiceRecord', '#chatStatus',
    '#chatSendChannel', '#chatRecipientRow', '#chatRecipient', '#chatFeed'])
    els[id] = element();
  els['#game'] = element({ classList: { contains: (c) => c === 'hidden' && els['#game'].isHidden } });
  els['#game'].isHidden = gameHidden;
  const calls = [];
  const timers = [];
  const state = { apiImpl: async () => ({ cursor: 1, events: [], reset: false }) };
  const code = [
    'let authenticated=env.authenticated,currentCharacterName=env.name,chatReady=false,',
    "currentChatSendChannel='public',socialTimer=null,socialPollActive=false,socialPollFailures=0,socialCursor=null;",
    "function currentWebInterest(){return authenticated===false||els['#game'].isHidden?'NO_WEB':'COMBAT';}",
    functionSource('chatPrerequisitesMet'), functionSource('chatChannelHint'),
    functionSource('applyChatReadiness'), functionSource('selectChatSendChannel'),
    functionSource('pollSocial'), 'const submit=' + submitSource() + ';',
    'return {submit,pollSocial,applyChatReadiness,selectChatSendChannel,',
    'get chatReady(){return chatReady},get failures(){return socialPollFailures}};',
  ].join('\n');
  const stubs = {
    els, env: { authenticated, name },
    $: (selector) => els[selector], show() {},
    chatChannelDefs: { all: { label: '全部', readonly: true }, public: { label: '一般' }, private: { label: '密語', target: true } },
    ObservationInterest: { NO_WEB: 'NO_WEB', COMBAT_PAGE: 'COMBAT' },
    api: (url, options) => { calls.push({ url, options }); return state.apiImpl(url, options); },
    renderSocialDelta() {}, policyForInterest: () => ({ socialPollMs: 1000 }),
    POLL_RETRY_MAX_MS: 30000, performance: { now: () => 0 },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
    socialNode: () => element({ querySelector: () => element(), classList: { add() {}, remove() {} }, dataset: {} }),
    pendingChatKey: (...parts) => parts.join('|'), pendingChatRows: new Map(), currentChatChannel: 'all',
  };
  const run = new Function(...Object.keys(stubs), code)(...Object.values(stubs));
  return { run, els, calls, timers, state };
}
const enabled = (h) => !h.els['#chatInput'].disabled && !h.els['#chatSend'].disabled;
let checks = 0;
const check = (fn) => { fn(); checks += 1; };

// The historical ready transition must be centralized, never hard coded.
check(() => assert.equal((app.match(/chatReady\s*=[^=]/g) || []).length, 2));
check(() => assert.match(functionSource('enterGame'), /void pollSocial\(\);/));
check(() => assert.match(functionSource('enterGame'), /applyChatReadiness\(false,/));

// authenticated + live social context -> ready and controls enabled
await (async () => {
  const h = harness();
  h.run.applyChatReadiness(false, '同步');
  assert.equal(enabled(h), false);
  await h.run.pollSocial();
  assert.equal(h.run.chatReady, true);
  assert.equal(enabled(h), true);
  assert.equal(h.calls[0].url, '/api/social');
  assert.equal(h.timers.length, 1);
  checks += 1;
})();

// unauthenticated / hidden game / missing character -> false and controls disabled
await (async () => {
  for (const options of [{ authenticated: false }, { gameHidden: true }]) {
    const h = harness(options);
    await h.run.pollSocial();
    assert.equal(h.run.chatReady, false);
    assert.equal(enabled(h), false);
    assert.equal(h.calls.length, 0);
  }
  const h = harness({ name: '' });
  await h.run.pollSocial();
  assert.equal(h.run.chatReady, false);
  assert.equal(h.els['#chatInput'].disabled, true);
  h.run.applyChatReadiness(true);
  assert.equal(h.run.chatReady, false);
  checks += 1;
})();

// transport failure fails closed; reconnect recovers; login failure is distinct
await (async () => {
  const h = harness();
  await h.run.pollSocial();
  assert.equal(h.run.chatReady, true);
  h.state.apiImpl = async () => { throw new Error('network down'); };
  await h.run.pollSocial();
  assert.equal(h.run.chatReady, false);
  assert.equal(enabled(h), false);
  assert.equal(h.els['#chatStatus'].textContent, '對話重新連線中');
  assert.equal(h.run.failures, 1);
  h.state.apiImpl = async () => ({ cursor: 2, events: [], reset: false });
  await h.run.pollSocial();
  assert.equal(h.run.chatReady, true);
  assert.equal(enabled(h), true);
  h.state.apiImpl = async () => { throw new Error('請先登入'); };
  await h.run.pollSocial();
  assert.equal(h.run.chatReady, false);
  assert.equal(h.els['#chatStatus'].textContent, '請重新登入後使用對話');
  checks += 1;
})();

// single flight: overlapping polls issue one request
await (async () => {
  const h = harness();
  let release;
  h.state.apiImpl = () => new Promise((resolve) => { release = () => resolve({ cursor: 1, events: [] }); });
  const first = h.run.pollSocial();
  await h.run.pollSocial();
  release();
  await first;
  assert.equal(h.calls.length, 1);
  assert.equal(h.run.chatReady, true);
  checks += 1;
})();

// channel changes never re-enable a non-ready chat; ready state keeps emotion/voice rules
await (async () => {
  const h = harness();
  h.run.applyChatReadiness(false, '同步');
  h.run.selectChatSendChannel('private');
  assert.equal(enabled(h), false);
  assert.equal(h.els['#chatStatus'].textContent, '同步');
  await h.run.pollSocial();
  h.run.selectChatSendChannel('private');
  assert.equal(enabled(h), true);
  assert.equal(h.els['#voiceRecord'].disabled, true);
  h.run.selectChatSendChannel('public');
  assert.equal(h.els['#voiceRecord'].disabled, false);
  checks += 1;
})();

// send while not ready is rejected before any request; ready send posts through the API
await (async () => {
  const h = harness();
  h.run.applyChatReadiness(false, '同步');
  h.els['#chatInput'].value = 'hello';
  await h.run.submit({ preventDefault() {} });
  assert.equal(h.calls.length, 0);
  assert.equal(h.els['#chatInput'].value, 'hello');
  await h.run.pollSocial();
  h.calls.length = 0;
  h.state.apiImpl = async () => ({ commandId: 'c1' });
  await h.run.submit({ preventDefault() {} });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(h.calls[0].options.body), { action: 'chat', channel: 'public', target: '', message: 'hello' });
  assert.equal(enabled(h), true);
  h.els['#chatInput'].value = 'again';
  h.state.apiImpl = async () => { throw new Error('登入已過期'); };
  await h.run.submit({ preventDefault() {} });
  assert.equal(h.run.chatReady, false);
  assert.equal(h.els['#chatSend'].disabled, true);
  checks += 1;
})();

console.log('PLAYER_CHAT_READY_PASS checks=' + checks);
