import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// G8L-70/G8L-71 Player chat readiness: controls open only when the inbound
// Native-confirmed feed AND the outbound capability for the channel are proven.
// G8L-252: the chat channel controls live in chat-channels.js, loaded before app.js.
const app = (await Promise.all(['ops/ro-stack/dashboard/chat-channels.js', 'ops/ro-stack/dashboard/app.js']
  .map((file) => readFile(file, 'utf8')))).join('\n').replace(/\r\n/g, '\n');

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
function constSource(name) {
  const start = app.indexOf('const ' + name + ' = {');
  assert.ok(start >= 0, 'missing const ' + name);
  return app.slice(start, balanced(app, app.indexOf('{', start))) + ';';
}
function submitSource() {
  const marker = "$('#chatForm').onsubmit = ";
  const start = app.indexOf(marker);
  assert.ok(start >= 0, 'missing chat submit handler');
  const open = app.indexOf('{', app.indexOf('=>', start));
  return app.slice(start + marker.length, balanced(app, open));
}

function element(extra = {}) {
  const el = { disabled: false, textContent: '', value: '', placeholder: '', hidden: false, removed: false,
    dataset: {}, classes: new Set(), focus() { this.focused = true; },
    querySelector: () => null, append() {}, remove() { this.removed = true; }, scrollTop: 0, scrollHeight: 0, ...extra };
  el.classList = { contains: (c) => el.classes.has(c), add: (c) => el.classes.add(c), remove: (c) => el.classes.delete(c) };
  return el;
}
const READY = { publicText: { outbound: true, inbound: true, reason: null },
  privateText: { outbound: true, inbound: true, reason: null }, emotion: false, voice: false };
function harness({ authenticated = true, name = 'Tester', gameHidden = false } = {}) {
  const els = {};
  for (const id of ['#chatInput', '#chatSend', '#emotionToggle', '#voiceRecord', '#chatStatus',
    '#chatSendChannel', '#chatRecipientRow', '#chatRecipient', '#chatFeed'])
    els[id] = element();
  els['#game'] = element();
  els['#game'].classList.contains = (c) => c === 'hidden' && els['#game'].isHidden;
  els['#game'].isHidden = gameHidden;
  const calls = [], timers = [], rows = [];
  const state = { apiImpl: async () => ({ cursor: 'c1', events: [], reset: false, capabilities: READY }) };
  const code = [
    'let authenticated=env.authenticated,currentCharacterName=env.name,chatReady=false,chatTransportReady=false,chatCapabilities=null,',
    "currentChatSendChannel='public',socialTimer=null,socialPollActive=false,socialPollFailures=0,socialCursor=null,lastState={character:{charId:150105}};",
    "function currentWebInterest(){return authenticated===false||els['#game'].isHidden?'NO_WEB':'COMBAT';}",
    constSource('chatErrorTexts'), functionSource('chatErrorText'), functionSource('chatCapabilityReady'), functionSource('chatChannelUnwired'),
    functionSource('chatPrerequisitesMet'), functionSource('chatChannelHint'),
    functionSource('applyChatReadiness'), functionSource('selectChatSendChannel'),
    functionSource('pollSocial'), functionSource('trackChatCommand'), 'const submit=' + submitSource() + ';',
    'return {submit,pollSocial,applyChatReadiness,selectChatSendChannel,trackChatCommand,',
    'get chatReady(){return chatReady},get failures(){return socialPollFailures}};',
  ].join('\n');
  const stubs = {
    els, env: { authenticated, name },
    $: (selector) => els[selector], show() {},
    chatChannelDefs: { all: { label: '全部', readonly: true }, public: { label: '一般', capability: 'publicText' },
      private: { label: '密語', capability: 'privateText', target: true }, party: { label: '隊伍', capability: 'partyText' },
      global: { label: '全服', capability: 'globalText' }, guild: { label: '公會', capability: 'guildText' }, clan: { label: '家族' } },
    ObservationInterest: { NO_WEB: 'NO_WEB', COMBAT_PAGE: 'COMBAT' },
    api: (url, options) => { calls.push({ url, options }); return state.apiImpl(url, options); },
    renderSocialDelta() {}, policyForInterest: () => ({ socialPollMs: 1000 }),
    POLL_RETRY_MAX_MS: 30000, performance: { now: () => 0 },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); if (ms <= 500) queueMicrotask(fn); return timers.length; }, clearTimeout() {},
    socialNode: () => { const row = element(); const span = element(); row.querySelector = () => span; row.span = span; rows.push(row); return row; },
    pendingChatKey: (...parts) => parts.join('|'), pendingChatRows: new Map(), currentChatChannel: 'all',
  };
  const run = new Function(...Object.keys(stubs), code)(...Object.values(stubs));
  return { run, els, calls, timers, state, rows, pending: stubs.pendingChatRows };
}
const enabled = (h) => !h.els['#chatInput'].disabled && !h.els['#chatSend'].disabled;
const settle = async () => { for (let i = 0; i < 80; i += 1) await Promise.resolve(); };
let checks = 0;
const check = async (name, fn) => { await fn(); checks += 1; console.log('PASS ' + name); };

await check('ready_transition_centralized', () => {
  assert.equal((app.match(/chatReady\s*=[^=]/g) || []).length, 2);
  assert.match(functionSource('enterGame'), /void pollSocial\(\);/);
  assert.match(functionSource('enterGame'), /applyChatReadiness\(false,/);
});
await check('ready_only_when_inbound_and_outbound_proven', async () => {
  const h = harness();
  h.run.applyChatReadiness(false, '同步');
  assert.equal(enabled(h), false);
  await h.run.pollSocial();
  assert.equal(h.run.chatReady, true);
  assert.equal(enabled(h), true);
  assert.equal(h.calls[0].url, '/api/social');
});
await check('outbound_unavailable_fails_closed_with_reason', async () => {
  const h = harness();
  h.state.apiImpl = async () => ({ cursor: 'c1', events: [], capabilities: { publicText: { outbound: false, inbound: true, reason: 'CHAT_CHARACTER_OFFLINE' } } });
  await h.run.pollSocial();
  assert.equal(h.run.chatReady, false);
  assert.equal(enabled(h), false);
  assert.match(h.els['#chatStatus'].textContent, /不在線上/);
});
await check('missing_capabilities_fail_closed', async () => {
  const h = harness();
  h.state.apiImpl = async () => ({ cursor: 'c1', events: [] });
  await h.run.pollSocial();
  assert.equal(h.run.chatReady, false);
  assert.equal(enabled(h), false);
});
await check('unauth_hidden_or_no_character_fail_closed', async () => {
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
});
await check('inbound_failure_closes_then_reconnect_recovers', async () => {
  const h = harness();
  await h.run.pollSocial();
  h.state.apiImpl = async () => { throw new Error('network down'); };
  await h.run.pollSocial();
  assert.equal(h.run.chatReady, false);
  assert.equal(h.els['#chatStatus'].textContent, '對話重新連線中');
  h.state.apiImpl = async () => ({ cursor: 'c2', events: [], capabilities: READY });
  await h.run.pollSocial();
  assert.equal(h.run.chatReady, true);
  h.state.apiImpl = async () => { throw new Error('請先登入'); };
  await h.run.pollSocial();
  assert.equal(h.els['#chatStatus'].textContent, '請重新登入後使用對話');
});
await check('single_flight_poll', async () => {
  const h = harness();
  let release;
  h.state.apiImpl = () => new Promise((resolve) => { release = () => resolve({ cursor: 'c1', events: [], capabilities: READY }); });
  const first = h.run.pollSocial();
  await h.run.pollSocial();
  release();
  await first;
  assert.equal(h.calls.length, 1);
  assert.equal(h.run.chatReady, true);
});
await check('non_public_channel_emotion_voice_closed', async () => {
  const h = harness();
  h.run.applyChatReadiness(false, '同步');
  // G8L-239: the emote picker toggle follows the chat connection only.
  assert.equal(h.els['#emotionToggle'].disabled, true);
  await h.run.pollSocial();
  assert.equal(h.els['#emotionToggle'].disabled, false);
  h.run.selectChatSendChannel('clan'); // G8L-251: guild is wired; clan is still unwired.
  assert.equal(enabled(h), false);
  assert.match(h.els['#chatStatus'].textContent, /尚未開放/);
  assert.equal(h.els['#chatInput'].placeholder, '此頻道尚未開放');
  // Emotes are area-scoped: the picker stays openable (it shows 尚未開放 itself).
  assert.equal(h.els['#emotionToggle'].disabled, false);
  assert.equal(h.els['#voiceRecord'].disabled, true);
  h.run.selectChatSendChannel('public');
  assert.equal(enabled(h), true);
  assert.doesNotMatch(h.els['#chatInput'].placeholder, /尚未開放/);
  assert.equal(h.els['#voiceRecord'].disabled, true);
  assert.equal(h.els['#emotionToggle'].disabled, false);
});
// G8L-239: global follows its own server capability; closed until the Native receipt flag.
await check('global_channel_follows_global_capability', async () => {
  const h = harness();
  h.state.apiImpl = async () => ({ cursor: 'c1', events: [], reset: false,
    capabilities: { ...READY, globalText: { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' } } });
  await h.run.pollSocial();
  h.run.selectChatSendChannel('global');
  assert.equal(enabled(h), false);
  assert.match(h.els['#chatStatus'].textContent, /尚未開放/);
  h.state.apiImpl = async () => ({ cursor: 'c1', events: [], reset: false, capabilities: READY });
  await h.run.pollSocial();
  assert.equal(enabled(h), false);
  h.state.apiImpl = async (url, options) => url === '/api/social' && options
    ? { commandId: JSON.parse(options.body).commandId, status: 'QUEUED' }
    : { cursor: 'c1', events: [], reset: false, capabilities: { ...READY, globalText: { outbound: true, inbound: true, reason: null } } };
  await h.run.pollSocial();
  assert.equal(enabled(h), true);
  assert.match(h.els['#chatStatus'].textContent, /所有在線玩家/);
  h.calls.length = 0;
  h.els['#chatInput'].value = 'hi all';
  await h.run.submit({ preventDefault() {} });
  assert.equal(JSON.parse(h.calls[0].options.body).channel, 'global');
  h.state.apiImpl = async () => ({ cursor: 'c1', events: [], reset: false,
    capabilities: { ...READY, globalText: { outbound: false, inbound: true, reason: 'CHAT_CHARACTER_OFFLINE' } } });
  await h.run.pollSocial();
  assert.equal(enabled(h), false);
  assert.match(h.els['#chatStatus'].textContent, /不在線上/);
  assert.equal(constSource('chatErrorTexts').includes("CHAT_MUTED_BY_NATIVE_POLICY: '角色目前被禁言"), true);
});
// G8L-251: guild follows its own server capability; closed until the Native receipt flag.
await check('guild_channel_follows_guild_capability', async () => {
  const h = harness();
  h.state.apiImpl = async () => ({ cursor: 'c1', events: [], reset: false,
    capabilities: { ...READY, guildText: { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' } } });
  await h.run.pollSocial();
  h.run.selectChatSendChannel('guild');
  assert.equal(enabled(h), false);
  assert.match(h.els['#chatStatus'].textContent, /尚未開放/);
  h.state.apiImpl = async () => ({ cursor: 'c1', events: [], reset: false, capabilities: READY });
  await h.run.pollSocial();
  assert.equal(enabled(h), false, 'missing guildText fails closed');
  h.state.apiImpl = async (url, options) => url === '/api/social' && options
    ? { commandId: JSON.parse(options.body).commandId, status: 'QUEUED' }
    : { cursor: 'c1', events: [], reset: false, capabilities: { ...READY, guildText: { outbound: true, inbound: true, reason: null } } };
  await h.run.pollSocial();
  assert.equal(enabled(h), true);
  assert.match(h.els['#chatStatus'].textContent, /公會成員/);
  h.calls.length = 0;
  h.els['#chatInput'].value = 'guild hi';
  await h.run.submit({ preventDefault() {} });
  const body = JSON.parse(h.calls[0].options.body);
  assert.equal(body.channel, 'guild');
  assert.equal('target' in body, false);
  const errors = constSource('chatErrorTexts');
  for (const code of ['GUILD_MEMBERSHIP_REQUIRED', 'GUILD_DATA_UNAVAILABLE', 'GUILD_NATIVE_REJECT'])
    assert.match(errors, new RegExp(code + ": '[^']*公會"));
});
await check('send_while_not_ready_rejected_without_request', async () => {
  const h = harness();
  h.run.applyChatReadiness(false, '同步');
  h.els['#chatInput'].value = 'hello';
  await h.run.submit({ preventDefault() {} });
  assert.equal(h.calls.length, 0);
  assert.equal(h.els['#chatInput'].value, 'hello');
});
// G8L-240: party follows its own server capability; closed until Native receipts exist.
await check('party_channel_follows_party_capability', async () => {
  const h = harness();
  h.state.apiImpl = async () => ({ cursor: 'c1', events: [], reset: false,
    capabilities: { ...READY, partyText: { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' } } });
  await h.run.pollSocial();
  h.run.selectChatSendChannel('party');
  assert.equal(enabled(h), false);
  assert.match(h.els['#chatStatus'].textContent, /尚未開放/);
  h.state.apiImpl = async (url, options) => url === '/api/social' && options
    ? { commandId: JSON.parse(options.body).commandId, status: 'QUEUED' }
    : { cursor: 'c1', events: [], reset: false, capabilities: { ...READY, partyText: { outbound: true, inbound: true, reason: null } } };
  await h.run.pollSocial();
  assert.equal(enabled(h), true);
  assert.match(h.els['#chatStatus'].textContent, /同隊/);
  h.calls.length = 0;
  h.els['#chatInput'].value = 'party hi';
  await h.run.submit({ preventDefault() {} });
  assert.equal(JSON.parse(h.calls[0].options.body).channel, 'party');
});
await check('send_posts_session_bound_command_without_identity', async () => {
  const h = harness();
  await h.run.pollSocial();
  h.calls.length = 0;
  h.els['#chatInput'].value = ' hello hub ';
  h.state.apiImpl = async (url, options) => url === '/api/social' ? { commandId: JSON.parse(options.body).commandId, status: 'QUEUED' } : new Promise(() => {});
  await h.run.submit({ preventDefault() {} });
  const sent = JSON.parse(h.calls[0].options.body);
  assert.deepEqual(Object.keys(sent).sort(), ['action', 'channel', 'commandId', 'message']);
  assert.equal(sent.message, 'hello hub');
  assert.match(sent.commandId, /^[0-9a-f-]{36}$/);
  assert.equal(h.pending.has(sent.commandId), true);
  assert.equal(h.rows[0].classes.has('error'), false);
});
await check('whisper_opens_only_with_private_capability', async () => {
  const h = harness();
  h.state.apiImpl = async () => ({ cursor: 'c1', events: [], capabilities: { ...READY, privateText: { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' } } });
  await h.run.pollSocial();
  h.run.selectChatSendChannel('private');
  assert.equal(enabled(h), false);
  assert.match(h.els['#chatStatus'].textContent, /尚未開放/);
  h.state.apiImpl = async () => ({ cursor: 'c1', events: [], capabilities: READY });
  await h.run.pollSocial();
  assert.equal(enabled(h), true);
  assert.equal(h.els['#chatInput'].placeholder, '輸入密語內容');
  assert.match(h.els['#chatStatus'].textContent, /密語/);
});
await check('whisper_send_requires_and_posts_target', async () => {
  const h = harness();
  await h.run.pollSocial();
  h.run.selectChatSendChannel('private');
  h.calls.length = 0;
  h.els['#chatInput'].value = 'psst';
  h.els['#chatRecipient'].value = '  ';
  await h.run.submit({ preventDefault() {} });
  assert.equal(h.calls.length, 0);
  assert.match(h.els['#chatStatus'].textContent, /密語對象/);
  h.els['#chatRecipient'].value = ' Alice ';
  h.state.apiImpl = async (url, options) => url === '/api/social' ? { commandId: JSON.parse(options.body).commandId, status: 'QUEUED' } : new Promise(() => {});
  await h.run.submit({ preventDefault() {} });
  const sent = JSON.parse(h.calls[0].options.body);
  assert.deepEqual(Object.keys(sent).sort(), ['action', 'channel', 'commandId', 'message', 'target']);
  assert.deepEqual([sent.channel, sent.target, sent.message], ['private', 'Alice', 'psst']);
});
await check('whisper_native_reject_reason_shown', async () => {
  for (const [reasonCode, text] of [['WHISPER_TARGET_OFFLINE', /不在線上/], ['WHISPER_BLOCKED', /拒收/], ['WHISPER_SENDER_MUTED', /禁言/]]) {
    const h = harness();
    await h.run.pollSocial();
    h.run.selectChatSendChannel('private');
    h.els['#chatRecipient'].value = 'Alice';
    h.els['#chatInput'].value = 'psst';
    let id;
    h.state.apiImpl = async (url, options) => {
      if (url === '/api/social' && options) { id = JSON.parse(options.body).commandId; return { commandId: id }; }
      if (url.endsWith(id)) return { command: { status: 'REJECTED', reasonCode } };
      return { cursor: 'c1', events: [], capabilities: READY };
    };
    await h.run.submit({ preventDefault() {} });
    await settle();
    assert.equal(h.rows[0].classes.has('error'), true);
    assert.match(h.els['#chatStatus'].textContent, text);
  }
});
await check('native_byte_limit_checked_before_send', async () => {
  const h = harness();
  await h.run.pollSocial();
  h.calls.length = 0;
  h.els['#chatInput'].value = '字'.repeat(27);
  await h.run.submit({ preventDefault() {} });
  assert.equal(h.calls.length, 0);
  assert.equal(h.els['#chatInput'].value, '字'.repeat(27));
  assert.match(h.els['#chatStatus'].textContent, /太長/);
});
await check('native_reject_marks_row_failed', async () => {
  const h = harness();
  await h.run.pollSocial();
  h.els['#chatInput'].value = 'blocked';
  let id;
  h.state.apiImpl = async (url, options) => {
    if (url === '/api/social') { id = JSON.parse(options.body).commandId; return { commandId: id }; }
    if (url.endsWith(id)) return { command: { status: 'REJECTED', reasonCode: 'MESSAGE_REJECTED_BY_NATIVE_POLICY' } };
    return { cursor: 'c1', events: [], capabilities: READY };
  };
  await h.run.submit({ preventDefault() {} });
  await settle();
  assert.ok(h.calls.some((c) => c.url === '/api/ro/agents/150105/ownership/commands/' + id));
  assert.equal(h.rows[0].classes.has('error'), true);
  assert.equal(h.pending.has(id), false);
  assert.match(h.els['#chatStatus'].textContent, /拒絕/);
});
await check('native_confirm_requests_authoritative_feed_row_stays_pending', async () => {
  const h = harness();
  await h.run.pollSocial();
  h.els['#chatInput'].value = 'ok';
  let id, feedReads = 0;
  h.state.apiImpl = async (url, options) => {
    if (url === '/api/social' && options) { id = JSON.parse(options.body).commandId; return { commandId: id }; }
    if (url.includes('/ownership/commands/')) return { command: { status: 'CONFIRMED' } };
    feedReads += 1;
    return { cursor: 'c2', events: [], capabilities: READY };
  };
  await h.run.submit({ preventDefault() {} });
  await settle();
  assert.equal(feedReads, 1);
  // Confirmation alone does not complete the row; only the feed event does.
  assert.equal(h.pending.has(id), true);
  assert.equal(h.rows[0].classes.has('error'), false);
});
await check('server_command_identity_mismatch_fails', async () => {
  const h = harness();
  await h.run.pollSocial();
  h.els['#chatInput'].value = 'x';
  h.state.apiImpl = async () => ({ commandId: '00000000-0000-0000-0000-000000000001' });
  await h.run.submit({ preventDefault() {} });
  assert.equal(h.rows[0].classes.has('error'), true);
});
await check('login_expiry_closes_controls', async () => {
  const h = harness();
  await h.run.pollSocial();
  h.els['#chatInput'].value = 'again';
  h.state.apiImpl = async () => { throw new Error('登入已過期'); };
  await h.run.submit({ preventDefault() {} });
  assert.equal(h.run.chatReady, false);
  assert.equal(h.els['#chatSend'].disabled, true);
});

// renderSocialDelta: the authoritative event replaces the pending row only by
// exact command identity; another sender's identical text never does.
await check('feed_event_replaces_pending_by_command_identity', () => {
  const appended = [];
  const feed = element({ childElementCount: 0, append: (n) => appended.push(n), replaceChildren() {}, querySelector: () => null });
  const pending = new Map(), mine = element(), other = element();
  pending.set('11111111-1111-1111-1111-111111111111', mine);
  pending.set('public||same', other);
  const status = element();
  const fn = new Function('$', 'socialEvents', 'pendingChatRows', 'currentCharacterName', 'socialNode', 'applyChatFilter', 'pendingChatKey',
    functionSource('isInternalChatEvent') + '\n' + functionSource('renderSocialDelta') + '\nreturn renderSocialDelta;')(
    (s) => (s === '#chatFeed' ? feed : status), [], pending, 'Tester', () => element(), () => {}, (...p) => p.join('|'));
  fn([{ type: 'chat', channel: 'public', sender: 'Tester', message: 'same', at: 1, commandId: '22222222-2222-2222-2222-222222222222', own: false }]);
  assert.equal(other.removed, false);
  assert.equal(mine.removed, false);
  fn([{ type: 'chat', channel: 'public', sender: 'Tester', message: 'hi', at: 2, commandId: '11111111-1111-1111-1111-111111111111', own: true }]);
  assert.equal(mine.removed, true);
  assert.equal(pending.has('11111111-1111-1111-1111-111111111111'), false);
  assert.equal(appended.at(-1).dataset.commandId, '11111111-1111-1111-1111-111111111111');
  assert.match(status.textContent, /已確認/);
});

await check('unwired_label_follows_capability_key', async () => {
  const defsStart = app.indexOf('const chatChannelDefs = Object.freeze(');
  const defs = new Function('return ' + app.slice(app.indexOf('{', defsStart), balanced(app, app.indexOf('{', defsStart))))();
  const unwired = new Function('chatChannelDefs', functionSource('chatChannelUnwired') + '\nreturn chatChannelUnwired;')(defs);
  const open = Object.keys(defs).filter((channel) => !unwired(channel));
  // G8L-240 / G8L-241 / G8L-239 / G8L-251: party, whisper, global and guild are wired to server capabilities (closed until Native receipts).
  assert.deepEqual(open, ['all', 'public', 'private', 'party', 'guild', 'global', 'system']);
  assert.equal(defs.guild.capability, 'guildText');
  assert.equal(unwired('guild'), false);
  assert.equal(defs.party.capability, 'partyText');
  assert.equal(defs.global.capability, 'globalText');
  assert.equal(unwired('party'), false);
  assert.equal(unwired('global'), false);
  const { capability: _partyCapability, ...unwiredPartyDef } = defs.party;
  const withoutParty = new Function('chatChannelDefs', functionSource('chatChannelUnwired') + '\nreturn chatChannelUnwired;')(
    { ...defs, party: unwiredPartyDef });
  assert.equal(withoutParty('party'), true);
  const html = await readFile('ops/ro-stack/dashboard/index.html', 'utf8');
  for (const channel of Object.keys(defs).filter(unwired)) {
    assert.match(html, new RegExp('data-chat-channel="' + channel + '"'));
    assert.match(html, new RegExp('<option value="' + channel + '"'));
  }
  assert.match(app, /node\.tagName === 'OPTION' \? '（尚未開放）'/);
});

// G8L-241: whisper rows render as text only; the sender's own row names the recipient.
await check('whisper_row_renders_text_and_own_recipient', () => {
  const made = [];
  const doc = { createElement: (tag) => { const el = element({ tag, append(...kids) { this.kids = kids; } }); el.classList.add = (c) => el.classes.add(c);
    el.classList.contains = (c) => el.classes.has(c); el.setAttribute = () => {}; made.push(el); return el; } };
  const node = new Function('document', 'currentCharacterName', 'chatChannelBadges', 'emotionBySource',
    functionSource('socialNode') + '\nreturn socialNode;')(doc, 'Tester', { private: '密語' }, new Map());
  const own = node({ type: 'chat', channel: 'private', sender: 'Tester', target: '<img src=x>', message: '<b>hi</b>', at: 1, own: true });
  assert.deepEqual(own.kids.map((k) => k.textContent), [own.kids[0].textContent, '密語', 'Tester → <img src=x>', '<b>hi</b>']);
  assert.equal(own.dataset.chatChannel, 'private');
  const inbound = node({ type: 'chat', channel: 'private', sender: 'Alice', target: 'Tester', message: 'yo', at: 1, own: false });
  assert.equal(inbound.kids[2].textContent, 'Alice');
  assert.doesNotMatch(functionSource('socialNode'), /innerHTML/);
});

console.log('PLAYER_CHAT_READY_PASS checks=' + checks);
