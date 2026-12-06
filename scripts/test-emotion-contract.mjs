import assert from 'node:assert/strict';
import {
  EMOTION_ACTION, EMOTION_ACTIONS, EMOTION_CATALOG, EMOTION_NATIVE_RECEIPT, createEmotionFeed, createEmotionSubmit,
  emotionCapability, emotionFeedSql, emotionVisible, mergeEmotionFeed, normalizeEmotionRequest, parseEmotionReceipt,
} from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import { PublicChatError, parsePublicChatReceipt, selectPublicChatFeed } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { emoteErrorText, emoteReadiness, emoteText, mountEmotePicker } from '../ops/ro-stack/dashboard/chat-emotes.mjs';
import { dashboardAssetUrl, dashboardModuleScriptUrl, readDashboardTestFile } from './lib/dashboard-asset-version-test.mjs';

// G8L-239 emotes: pure contract, Dashboard wiring and the picker with DOM doubles.
let checks = 0;
const check = async (name, fn) => { await fn(); checks += 1; console.log('PASS ' + name); };
const id = (n) => n.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000';
const fixedId = () => id(9);
const rejects = (fn, status, code) => assert.throws(fn, (e) => e instanceof PublicChatError && e.statusCode === status && e.code === code);
const read = async (file) => readDashboardTestFile(file, 'utf8').replace(/\r\n/g, '\n');

// rAthena enum emotion_type, ET_SURPRISE = 0 .. ET_CONGRATULATION = 46 (src/map/clif.hpp).
const RATHENA_ET = ['ET_SURPRISE', 'ET_QUESTION', 'ET_DELIGHT', 'ET_THROB', 'ET_SWEAT', 'ET_AHA', 'ET_FRET', 'ET_ANGER',
  'ET_MONEY', 'ET_THINK', 'ET_SCISSOR', 'ET_ROCK', 'ET_WRAP', 'ET_FLAG', 'ET_BIGTHROB', 'ET_THANKS', 'ET_KEK', 'ET_SORRY',
  'ET_SMILE', 'ET_PROFUSELY_SWEAT', 'ET_SCRATCH', 'ET_BEST', 'ET_STARE_ABOUT', 'ET_HUK', 'ET_O', 'ET_X', 'ET_HELP', 'ET_GO',
  'ET_CRY', 'ET_KIK', 'ET_CHUP', 'ET_CHUPCHUP', 'ET_HNG', 'ET_OK', 'ET_CHAT_PROHIBIT', 'ET_INDONESIA_FLAG', 'ET_STARE',
  'ET_HUNGRY', 'ET_COOL', 'ET_MERONG', 'ET_SHY', 'ET_GOODBOY', 'ET_SPTIME', 'ET_SEXY', 'ET_COMEON', 'ET_SLEEPY', 'ET_CONGRATULATION'];
// Native social_emotion_allowed() in ghost-island-rathena src/map/persistent_agent.cpp.
const NATIVE_ALLOWED = [0, 1, 2, 3, 4, 5, 7, 9, 10, 12, 14, 15, 16, 17, 20, 21, 23, 26, 28, 29, 30, 33, 36, 45, 46];

await check('catalog_is_the_existing_native_allowlist_with_rathena_names', async () => {
  assert.deepEqual(EMOTION_CATALOG.map((e) => e.id), NATIVE_ALLOWED);
  for (const e of EMOTION_CATALOG) assert.equal(e.et, RATHENA_ET[e.id], 'ET name for ' + e.id);
  assert.equal(EMOTION_CATALOG.some((e) => e.et === 'ET_CHAT_PROHIBIT'), false);
  // Same ids as the legacy plugin allowlist already in the repo.
  const plugin = await read('ops/ro-stack/openkore-plugins/status-export/status-export.pl');
  const legacy = /social_emotion'\) \{\n\s*my %allowed = map \{ \$_ => 1 \} \(([\d, ]+)\)/.exec(plugin)[1].split(',').map(Number);
  assert.deepEqual(legacy, NATIVE_ALLOWED);
  for (const e of EMOTION_CATALOG) assert.ok(e.symbol && e.label && e.source, 'display fields ' + e.id);
  assert.equal(Object.isFrozen(EMOTION_CATALOG) && Object.isFrozen(EMOTION_CATALOG[0]), true);
});

// G8L-211 chat p1 1a: production Native bd2c8188 contains the pa-emotion-v1 receipt (bdb3082a), so the default is
// open (migrated from the old default-false assertion); an explicit false still fails closed before any queue.
await check('flag_default_open_since_native_receipt', () => {
  assert.equal(EMOTION_NATIVE_RECEIPT, true);
  assert.deepEqual(normalizeEmotionRequest({ action: 'emotion', emotionId: 3 }, fixedId),
    { emotionId: 3, commandId: id(9), action: 'social_emotion' });
  assert.deepEqual(emotionCapability({ outbound: true, reason: null }), { outbound: true, inbound: true, reason: null });
});

await check('flag_false_fails_closed_before_queue', async () => {
  rejects(() => normalizeEmotionRequest({ action: 'emotion', emotionId: 3 }, fixedId, false), 501, 'CAPABILITY_NOT_NATIVE');
  assert.deepEqual(emotionCapability({ outbound: true, reason: null }, false), { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' });
  const env = { queued: [], rate: [], reads: 0 };
  const submit = createEmotionSubmit({ readCapability: async () => { env.reads += 1; return { outbound: true }; },
    enforceRateLimit: (...a) => env.rate.push(a), queueCommand: async (...a) => env.queued.push(a), newCommandId: fixedId,
    HttpError: Error, serverAgentOwner: 'SERVER_AGENT', nativeReceipt: false });
  await assert.rejects(submit({ accountId: 1, characterId: 2 }, { action: 'emotion', emotionId: 3 }),
    (e) => e.statusCode === 501 && e.message === 'CAPABILITY_NOT_NATIVE');
  assert.deepEqual([env.queued.length, env.rate.length, env.reads], [0, 0, 0]);
});

await check('request_validation_when_native_receipt_enabled', () => {
  assert.deepEqual(normalizeEmotionRequest({ action: 'emotion', emotionId: 46 }, fixedId, true),
    { emotionId: 46, commandId: id(9), action: 'social_emotion' });
  assert.equal(normalizeEmotionRequest({ action: 'emotion', emotionId: 0, commandId: id(3).toUpperCase() }, fixedId, true).commandId, id(3));
  for (const emotionId of [6, 8, 34, 47, 999, -1, 3.5, '3', null, undefined])
    rejects(() => normalizeEmotionRequest({ action: 'emotion', emotionId }, fixedId, true), 422, 'EMOTION_NOT_ALLOWED');
  for (const key of ['accountId', 'charId', 'characterId', 'actor', 'sender', 'account', 'char', 'senderCharId'])
    rejects(() => normalizeEmotionRequest({ action: 'emotion', emotionId: 3, [key]: 1 }, fixedId, true), 422, 'CHAT_IDENTITY_FIELD_FORBIDDEN');
  // Identity spoofing is rejected even while the flag is off.
  rejects(() => normalizeEmotionRequest({ action: 'emotion', emotionId: 3, charId: 1 }, fixedId), 422, 'CHAT_IDENTITY_FIELD_FORBIDDEN');
  rejects(() => normalizeEmotionRequest({ action: 'emotion', emotionId: 3, commandId: 'x' }, fixedId, true), 422, 'invalid_command_id');
  for (const body of [null, [], 'x', { action: 'chat', emotionId: 3 }])
    rejects(() => normalizeEmotionRequest(body, fixedId, true), 422, 'CHAT_REQUEST_INVALID');
  assert.deepEqual([...EMOTION_ACTIONS], [EMOTION_ACTION]);
});

class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
const stateRow = { charId: 150105, accountId: 2000163, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 41 };
const account = { accountId: 2000163, characterId: 150105 };
const submitEnv = (capability = { stateRow, outbound: true, reason: null }) => {
  const env = { queued: [], rate: [] };
  env.submit = createEmotionSubmit({ readCapability: async () => capability, enforceRateLimit: (...a) => env.rate.push(a),
    queueCommand: async (...a) => { env.queued.push(a); return { commandId: a[2].commandId, status: 'QUEUED' }; },
    newCommandId: fixedId, HttpError, serverAgentOwner: 'SERVER_AGENT', nativeReceipt: true });
  return env;
};
await check('submit_binds_session_actor_revision_and_server_payload', async () => {
  const env = submitEnv();
  assert.deepEqual(await env.submit(account, { action: 'emotion', emotionId: 21 }),
    { commandId: id(9), status: 'QUEUED', transport: 'persistent_agent_command' });
  assert.deepEqual(env.queued[0], [account, 150105, { action: 'social_emotion', commandId: id(9), expectedRevision: 41 }, { emotionId: 21 }]);
  assert.deepEqual(env.rate, [[2000163, 'emotion']]);
});
await check('submit_offline_legacy_and_ratelimit_never_queue', async () => {
  for (const [capability, message] of [
    [{ stateRow, outbound: false, reason: 'CHAT_CHARACTER_OFFLINE' }, 'CHAT_CHARACTER_OFFLINE'],
    [{ stateRow: { ...stateRow, controlOwner: 'OPENKORE' }, outbound: false, reason: 'CAPABILITY_NOT_NATIVE' }, 'LEGACY_OPENKORE_MIGRATION_REQUIRED'],
    [{ stateRow, outbound: false, reason: 'CAPABILITY_NOT_NATIVE' }, 'CAPABILITY_NOT_NATIVE'],
    [{ stateRow: null, outbound: false, reason: 'CHAT_ACTOR_UNAVAILABLE' }, 'CHAT_ACTOR_UNAVAILABLE'],
  ]) {
    const env = submitEnv(capability);
    await assert.rejects(env.submit(account, { action: 'emotion', emotionId: 3 }), (e) => e.statusCode === 409 && e.message === message);
    assert.equal(env.queued.length + env.rate.length, 0);
  }
  const env = submitEnv();
  env.submit = createEmotionSubmit({ readCapability: async () => ({ stateRow, outbound: true }),
    enforceRateLimit: () => { throw new Error('訊息發送過快'); }, queueCommand: async (...a) => env.queued.push(a),
    newCommandId: fixedId, HttpError, serverAgentOwner: 'SERVER_AGENT', nativeReceipt: true });
  await assert.rejects(env.submit(account, { action: 'emotion', emotionId: 3 }), /訊息發送過快/);
  assert.equal(env.queued.length, 0);
});
await check('capability_follows_resident_actor_when_enabled', () => {
  assert.deepEqual(emotionCapability({ outbound: true, reason: null }, true), { outbound: true, inbound: true, reason: null });
  assert.deepEqual(emotionCapability({ outbound: false, reason: 'CHAT_CHARACTER_OFFLINE' }, true),
    { outbound: false, inbound: true, reason: 'CHAT_CHARACTER_OFFLINE' });
  assert.equal(emotionCapability(null, true).outbound, false);
});

const receipt = (over = {}) => JSON.stringify({ schema: 'pa-emotion-v1', scope: 'area', authority: 'rathena.clif_emotion',
  accountId: 2000163, charId: 150105, sender: 'TEST_PLAYER', map: 'g8l_hub', x: 50, y: 50, range: 14, emotionId: 3,
  recipients: [150200], addressedCount: 1, recipientsTruncated: false, ...over });
const row = (n, at, over = {}, charId = 150105, action = 'social_emotion') => [id(n), String(charId), String(at), receipt(over), action];
await check('receipt_parse_exact_identity_and_action_binding', () => {
  const e = parseEmotionReceipt(row(1, 1000));
  assert.deepEqual([e.senderCharId, e.sender, e.map, e.emotionId, e.at], [150105, 'TEST_PLAYER', 'g8l_hub', 3, 1000]);
  for (const bad of [{ schema: 'pa-public-chat-v1' }, { scope: 'party' }, { authority: 'web' }, { charId: 1 }, { accountId: 0 },
    { emotionId: 6 }, { emotionId: 34 }, { emotionId: '3' }, { sender: '' }, { map: '../x' }, { recipients: ['a'] }, { recipients: null }])
    assert.equal(parseEmotionReceipt(row(1, 1000, bad)), null, JSON.stringify(bad));
  assert.equal(parseEmotionReceipt(row(1, 1000, {}, 150105, 'social_public')), null);
  assert.equal(parseEmotionReceipt([id(1), '150105', '1000', 'not json', 'social_emotion']), null);
  assert.equal(parseEmotionReceipt(['x', '150105', '1000', receipt(), 'social_emotion']), null);
  // An emotion receipt can never pass as chat text, under either action.
  assert.equal(parsePublicChatReceipt(row(1, 1000)), null);
  assert.equal(parsePublicChatReceipt(row(1, 1000, {}, 150105, 'social_public')), null);
});
await check('visibility_follows_native_recipients', () => {
  const e = parseEmotionReceipt(row(1, 1000));
  assert.equal(emotionVisible(e, 150105), true);
  assert.equal(emotionVisible(e, 150200), true);
  assert.equal(emotionVisible(e, 150300), false);
  assert.equal(emotionVisible(e, 0), false);
});

const chatReceipt = (over = {}) => JSON.stringify({ schema: 'pa-public-chat-v1', channel: 'public', scope: 'area',
  accountId: 2000163, charId: 150105, sender: 'TEST_PLAYER', map: 'g8l_hub', message: 'hi', recipients: [150200],
  authority: 'rathena.clif_GlobalMessage', ...over });
const chatRow = (n, at) => [id(n), '150105', String(at), chatReceipt()];
await check('merge_shares_chat_cursor_order_and_hides_recipients', () => {
  const chat = selectPublicChatFeed([chatRow(1, 1000), chatRow(3, 3000)], 150200, null);
  const merged = mergeEmotionFeed(chat, [row(2, 2000), row(2, 2000), row(4, 4000, { recipients: [999] }, 150400)], 150200, null);
  assert.deepEqual(merged.events.map((e) => [e.commandId, e.type]), [[id(1), 'chat'], [id(2), 'emotion'], [id(3), 'chat']]);
  assert.deepEqual(merged.events[1], { type: 'emotion', channel: 'public', sender: 'TEST_PLAYER', emotionId: 3, message: '愛心',
    at: 2000, commandId: id(2), map: 'g8l_hub', own: false });
  assert.equal(merged.reset, true);
  assert.equal(merged.cursor, '3000.' + id(3));
  const chatDelta = selectPublicChatFeed([chatRow(1, 1000), chatRow(3, 3000)], 150200, merged.cursor);
  const delta = mergeEmotionFeed(chatDelta, [row(2, 2000), row(5, 5000)], 150200, merged.cursor);
  assert.deepEqual(delta.events.map((e) => e.commandId), [id(5)]);
  assert.equal(delta.cursor, '5000.' + id(5));
  const idle = mergeEmotionFeed(selectPublicChatFeed([], 150200, delta.cursor), [row(5, 5000)], 150200, delta.cursor);
  assert.deepEqual([idle.events, idle.cursor], [[], delta.cursor]);
  assert.equal(mergeEmotionFeed(selectPublicChatFeed([], 150105, null), [row(2, 2000)], 150105, null).events[0].own, true);
});
await check('merge_caps_at_truncated_stream_so_cursor_never_skips', () => {
  const cursor = '0.' + id(0);
  // Chat hit the limit at t=2000; the later emotion must wait for the next poll.
  const chat = selectPublicChatFeed([chatRow(1, 1000), chatRow(3, 2000), chatRow(5, 9000)], 150200, cursor, 2);
  const capped = mergeEmotionFeed(chat, [row(2, 1500), row(4, 5000)], 150200, cursor, 2);
  assert.deepEqual(capped.events.map((e) => e.commandId), [id(1), id(2), id(3)]);
  assert.equal(capped.cursor, '2000.' + id(3));
  // Emotions hit the limit; chat after the last kept emotion waits too.
  const chat2 = selectPublicChatFeed([chatRow(9, 9000)], 150200, cursor, 2);
  const capped2 = mergeEmotionFeed(chat2, [row(2, 1000), row(4, 2000), row(6, 3000)], 150200, cursor, 2);
  assert.deepEqual(capped2.events.map((e) => e.commandId), [id(2), id(4)]);
  const reset = mergeEmotionFeed(selectPublicChatFeed([chatRow(1, 1000), chatRow(3, 3000)], 150200, null, 2),
    [row(2, 2000), row(4, 4000)], 150200, null, 2);
  assert.deepEqual(reset.events.map((e) => e.commandId), [id(3), id(4)]);
});
await check('feed_wrapper_is_identity_without_receipt_and_bounded_sql_with_it', async () => {
  const chat = { reset: true, cursor: 'c', events: [] };
  const queries = [];
  const off = createEmotionFeed({ sql: async (q) => queries.push(q), decodeHexText: (h) => h, windowMinutes: 30, nativeReceipt: false });
  assert.equal(await off(account, async () => chat)(null), chat);
  assert.equal(queries.length, 0);
  const hex = (t) => Buffer.from(t, 'utf8').toString('hex').toUpperCase();
  const on = createEmotionFeed({ sql: async (q) => { queries.push(q); return [id(2), '150200', '2000', hex(receipt({ charId: 150200, recipients: [150105] })), 'social_emotion'].join('\t'); },
    decodeHexText: (h) => Buffer.from(h, 'hex').toString('utf8'), windowMinutes: 30, nativeReceipt: true });
  const out = await on(account, async () => selectPublicChatFeed([], 150105, null))(null);
  assert.deepEqual(out.events.map((e) => [e.commandId, e.type, e.own]), [[id(2), 'emotion', false]]);
  const q = queries[0];
  assert.equal(q, emotionFeedSql(150105, 30));
  assert.match(q, /FORCE INDEX \(ix_agent_command_pending\)/);
  assert.match(q, /c\.command_status='CONFIRMED'/);
  assert.match(q, /INTERVAL 30 MINUTE/);
  assert.match(q, /c\.action IN \('social_emotion'\)/);
  assert.match(q, /s\.resident=1 OR s\.char_id=150105/);
  assert.match(q, /LIMIT 600;$/);
});

await check('dashboard_wiring_routes_emotion_through_contract_only', async () => {
  const source = await read('ops/ro-stack/dashboard.mjs');
  assert.match(source, /import \{EMOTION_ACTIONS, createEmotionFeed, createEmotionSubmit, emotionCapability\} from '\.\/dashboard\/emotion-contract\.mjs';/);
  assert.doesNotMatch(source, /allowedEmotionIds/);
  assert.match(source, /for \(const action of \[\.\.\.GACHA_ACTIONS, \.\.\.EMOTION_ACTIONS\]\) ownershipActions\.add\(action\);/);
  assert.match(source, /action === 'resume_paid_farm_switch' \|\| CHAT_ACTIONS\.has\(action\) \|\| EMOTION_ACTIONS\.has\(action\)\) \{\n\s*\/\/ Only trusted server paths/);
  assert.match(source, /createEmotionSubmit\(\{ readCapability: readPublicChatCapability, enforceRateLimit: enforceSocialRateLimit, queueCommand: queueOwnershipCommand, newCommandId: randomUUID, HttpError, serverAgentOwner: SERVER_AGENT_OWNER \}\)/);
  assert.match(source, /createEmotionFeed\(\{ sql, decodeHexText, windowMinutes: PUBLIC_CHAT_WINDOW_MINUTES \}\)/);
  assert.match(source, /emotion: emotionCapability\(capability\),/);
  assert.match(source, /await \(body\?\.action === 'emotion' \? submitEmotion : submitPublicChat\)\(account, body\)/);
  // Only the EMOTION wiring anchors are pinned. EOL is deliberately not asserted: dashboard.mjs has mixed LF/CRLF
  // since PR#146 (428e14523) and even these anchor lines are no longer uniformly CRLF, so EOL hygiene is not this test's job.
  for (const anchor of ['EMOTION_ACTIONS', 'createEmotionSubmit(', 'createEmotionFeed(', 'emotion: emotionCapability(capability),', 'submitEmotion : submitPublicChat'])
    assert.ok(source.includes(anchor), 'dashboard.mjs lost EMOTION wiring: ' + anchor);
});

// Picker with DOM doubles.
function el(tag) {
  const node = { tag, children: [], dataset: {}, attrs: {}, classes: new Set(), textContent: '', disabled: false, scrollTop: 0, scrollHeight: 0,
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
    append(...kids) { for (const k of kids) { k.parent = this; this.children.push(k); } },
    replaceChildren(...kids) { this.children = []; this.append(...kids); },
    remove() { this.removed = true; }, focus() { this.focused = true; },
    all() { return this.children.flatMap((c) => [c, ...c.all()]); },
    querySelectorAll(sel) { return sel === '[data-emotion-id]' ? this.all().filter((c) => c.dataset.emotionId !== undefined) : []; },
    querySelector(sel) { return sel === 'span' ? this.all().find((c) => c.tag === 'span') ?? null : null; },
    closest(sel) { let n = this; while (n) { if (sel === '[data-emotion-id]' && n.dataset.emotionId !== undefined) return n; n = n.parent; } return null; } };
  node.classList = { contains: (c) => node.classes.has(c), add: (c) => node.classes.add(c), remove: (c) => node.classes.delete(c),
    toggle: (c, on) => (on ? node.classes.add(c) : node.classes.delete(c)) };
  Object.defineProperty(node, 'className', { set: (v) => { node.classes = new Set(String(v).split(' ').filter(Boolean)); } });
  return node;
}
function picker({ capabilities, transportReady = true, prerequisites = true, apiImpl } = {}) {
  const els = { '#emotionPalette': el('div'), '#emotionToggle': el('button'), '#chatFeed': el('div'), '#chatStatus': el('small') };
  els['#emotionPalette'].classes.add('hidden');
  const h = { els, calls: [], tracked: [], pending: new Map() };
  h.api = mountEmotePicker({ $: (s) => els[s], doc: { createElement: el },
    show: (node, on) => (on ? node.classes.delete('hidden') : node.classes.add('hidden')),
    api: async (url, options) => { h.calls.push({ url, options }); return apiImpl ? apiImpl(url, options) : { commandId: JSON.parse(options.body).commandId }; },
    socialNode: (entry) => { const row = el('div'); row.entry = entry; row.classes.add('pending'); row.append(el('span')); return row; },
    pendingChatRows: h.pending, trackChatCommand: async (...a) => h.tracked.push(a), errorText: (c) => 'chat:' + c,
    randomUUID: () => id(7), state: () => ({ capabilities, transportReady, prerequisites, characterName: 'Tester' }) });
  h.buttons = () => els['#emotionPalette'].querySelectorAll('[data-emotion-id]');
  h.notice = () => els['#emotionPalette'].children.find((c) => c.classes.has('emote-notice'));
  h.tap = async (emotionId) => { els['#emotionPalette'].children.find((c) => c.classes.has('emote-grid')).onclick({
    target: h.buttons().find((b) => b.dataset.emotionId === String(emotionId)).children[0] }); for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
  return h;
}
const CLOSED = { publicText: { outbound: true, inbound: true, reason: null }, emotion: { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' } };
const OPEN = { ...CLOSED, emotion: { outbound: true, inbound: true, reason: null } };
await check('picker_flag_off_shows_not_open_and_queues_nothing', async () => {
  const h = picker({ capabilities: CLOSED });
  assert.equal(h.buttons().length, 25);
  h.els['#emotionToggle'].onclick();
  assert.equal(h.els['#emotionPalette'].classes.has('hidden'), false);
  assert.equal(h.els['#emotionToggle'].attrs['aria-expanded'], 'true');
  assert.equal(h.els['#emotionToggle'].classes.has('active'), true);
  assert.equal(h.notice().textContent, '此功能尚未開放');
  assert.equal(h.buttons().every((b) => b.disabled && b.attrs['aria-disabled'] === 'true'), true);
  await h.tap(3);
  assert.deepEqual([h.calls.length, h.pending.size, h.els['#chatFeed'].children.length], [0, 0, 0]);
  // Missing capability (older server) is also closed.
  assert.equal(picker({ capabilities: { publicText: CLOSED.publicText, emotion: false } }).api.refresh(), false);
  assert.deepEqual(emoteReadiness({ capabilities: OPEN, transportReady: false, prerequisites: true }), { ready: false, code: 'CHAT_NOT_CONNECTED' });
});
await check('picker_ready_posts_session_bound_emotion_and_tracks_receipt', async () => {
  const h = picker({ capabilities: OPEN });
  h.els['#emotionToggle'].onclick();
  assert.equal(h.buttons().some((b) => b.disabled), false);
  await h.tap(46);
  assert.equal(h.calls.length, 1);
  const sent = JSON.parse(h.calls[0].options.body);
  assert.deepEqual(Object.keys(sent).sort(), ['action', 'commandId', 'emotionId']);
  assert.deepEqual([h.calls[0].url, sent.action, sent.emotionId, sent.commandId], ['/api/social', 'emotion', 46, id(7)]);
  const row = h.pending.get(id(7));
  assert.equal(row.entry.type, 'emotion pending');
  assert.equal(row.entry.message, '🎉 恭喜');
  assert.equal(row.dataset.commandId, id(7));
  assert.equal(h.tracked[0][0], id(7));
  assert.equal(h.els['#emotionPalette'].classes.has('hidden'), true);
  assert.match(h.els['#chatStatus'].textContent, /等待遊戲伺服器確認/);
  // Native REJECTED reason from the tracker marks the row failed.
  h.tracked[0][1]('EMOTION_RATE_LIMITED');
  assert.equal(row.classes.has('error'), true);
  assert.equal(h.pending.has(id(7)), false);
  assert.equal(h.els['#chatStatus'].textContent, '表情使用過快，請稍候再送');
});
await check('picker_foreign_acceptance_stays_pending_and_proven_refusal_fails_its_row', async () => {
  const h = picker({ capabilities: OPEN, apiImpl: async () => ({ commandId: id(1) }) });
  await h.tap(3);
  assert.equal(h.els['#chatFeed'].children[0].classes.has('error'), false);
  assert.equal(h.pending.has(id(7)), true);
  assert.equal(h.tracked.length, 1);
  assert.equal(h.tracked[0][0], id(7));
  assert.match(h.els['#chatStatus'].textContent, /確認|未定/);
  assert.equal(h.calls.length, 1);
  const h2 = picker({ capabilities: OPEN, apiImpl: async () => {
    throw Object.assign(new Error('CAPABILITY_NOT_NATIVE'), {status: 501});
  } });
  await h2.tap(3);
  assert.equal(h2.pending.has(id(7)), true);
  assert.equal(h2.els['#chatFeed'].children[0].classes.has('error'), false);
  assert.match(h2.els['#chatStatus'].textContent, /確認|未定/);
  h2.tracked[0][1]('CAPABILITY_NOT_NATIVE');
  assert.equal(h2.pending.has(id(7)), false);
  assert.equal(h2.els['#chatFeed'].children[0].classes.has('error'), true);
  assert.equal(h2.els['#chatStatus'].textContent, '此功能尚未開放');
  assert.equal(emoteErrorText('EMOTION_SKILL_REQUIRED'), '需要基本技能 Lv.2 才能使用表情');
  assert.equal(emoteErrorText('CHAT_CHARACTER_OFFLINE', (c) => 'chat:' + c), 'chat:CHAT_CHARACTER_OFFLINE');
});
await check('feed_text_for_receipt_and_legacy_rows', () => {
  assert.equal(emoteText({ type: 'emotion', emotionId: 3, message: '愛心' }), '♥ 愛心');
  assert.equal(emoteText({ type: 'emotion', message: '*Heart*' }), '♥ 愛心');
  assert.equal(emoteText({ type: 'emotion', message: 'unknown' }), 'unknown');
});
await check('ui_assets_load_order_and_single_catalog_owner', async () => {
  const html = await read('ops/ro-stack/dashboard/index.html');
  const app = await read('ops/ro-stack/dashboard/app.js');
  const channels = await read('ops/ro-stack/dashboard/chat-channels.js');
  const css = await read('ops/ro-stack/dashboard/chat-emotes.css');
  assert.ok(html.indexOf(`<script type="module" src="${dashboardModuleScriptUrl(html, 'chat-emotes.mjs')}"></script>`) > html.indexOf('/app.js?v='));
  assert.ok(html.indexOf(dashboardAssetUrl('chat-emotes.css')) > html.indexOf('/game-glass.css?v='));
  assert.match(html, /id="emotionToggle"[\s\S]*aria-controls="emotionPalette"/);
  assert.doesNotMatch(app, /const emotions = \[|emotionBySource|#emotionPalette/);
  assert.match(app, /message\.textContent = window\.ChatEmotes\?\.text\(entry\) \?\? entry\.message;/);
  assert.match(channels, /\$\('#emotionToggle'\)\.disabled = !chatTransportReady \|\| !chatPrerequisitesMet\(\);/);
  assert.ok(app.split('\n').length - 1 <= 11811, 'app.js line budget');
  // Mobile-first: 5 columns, no fixed pixel widths that could overflow 390px.
  assert.match(css, /grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/);
  assert.doesNotMatch(css, /(?:^|[^-])width:\s*\d{3,}px/);
});

console.log('EMOTION_CONTRACT_PASS checks=' + checks);
