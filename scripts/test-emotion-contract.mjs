import { dashboardSourceWithReadRoutes } from './lib/dashboard-source.mjs';
import assert from 'node:assert/strict';
import {
  EMOTION_ACTION, EMOTION_ACTIONS, EMOTION_CATALOG, EMOTION_NATIVE_RECEIPT, MOTIONS, MOTION_ACTION, createEmotionSubmit,
  emotionById, emotionCapability, normalizeEmotionRequest,
} from '../ops/ro-stack/dashboard/emotion-contract.mjs';
import { PublicChatError } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import {
  COOLDOWN_FLOOR_MS, MOTION_POSES, PAD_TABS, RECENT_MAX, SPRITE_FILES, cooldownMs, emoteErrorText, emoteReadiness, isHunting,
  padTabs, recentPush, recentShown,
} from '../ops/ro-stack/dashboard/chat-emotes.mjs';
import { dashboardAssetUrl, dashboardModuleScriptUrl, readDashboardTestFile } from './lib/dashboard-asset-version-test.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

// G8L-239 emotes + G8L-211 chat p2 actions (user 12/06): pure contract, Dashboard wiring, pad rules and assets.
// The pad's DOM lifecycle is scripts/test-w2-f-emote-lifecycle.mjs.
let checks = 0;
const check = async (name, fn) => { await fn(); checks += 1; console.log('PASS ' + name); };
const id = (n) => n.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000';
const fixedId = () => id(9);
const rejects = (fn, status, code) => assert.throws(fn, (e) => e instanceof PublicChatError && e.statusCode === status && e.code === code);
const read = async (file) => readDashboardTestFile(file, 'utf8').replace(/\r\n/g, '\n');
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

// roBrowserLegacy emoticon window, slot order (upstream roBrowserLegacy src/DB/Emotions.js `order`, the window of
// UI/Components/Emoticons/Emoticons.js:283-301) as rAthena emotion_type ids. ET_CHAT_PROHIBIT (34) is not in the window.
const LEGACY_WINDOW = [0, 1, 2, 3, 14, 4, 5, 6, 7, 8, 9, 11, 10, 12, ...range(15, 33), ...range(36, 47), ...range(52, 57),
  65, 68, 69, ...range(71, 80)];

await check('catalog_is_the_legacy_emoticon_window', async () => {
  assert.equal(LEGACY_WINDOW.length, 64);
  assert.deepEqual(EMOTION_CATALOG.map((e) => e.id), LEGACY_WINDOW);
  assert.equal(EMOTION_CATALOG.some((e) => e.id === 34), false, 'ET_CHAT_PROHIBIT is a GM mute, not an emote');
  assert.equal(new Set(EMOTION_CATALOG.map((e) => e.sprite)).size, 64, 'one emotion.act action each');
  for (const e of EMOTION_CATALOG) assert.ok(Number.isInteger(e.sprite) && e.sprite >= 0 && typeof e.command === 'string' && e.command, String(e.id));
  // Spot checks against the Legacy list: [sprite, window slot, commands...].
  assert.deepEqual(emotionById(3), { id: 3, sprite: 3, command: 'lv' });
  assert.deepEqual(emotionById(4), { id: 4, sprite: 5, command: 'swt' });
  assert.equal(emotionById('3')?.id, 3);
  for (const bad of [34, 81, -1, 'x', null, undefined, '__proto__']) assert.equal(emotionById(bad), null, String(bad));
  assert.equal(Object.isFrozen(EMOTION_CATALOG) && Object.isFrozen(EMOTION_CATALOG[0]), true);
});

// roBrowserLegacy src/Controls/ProcessCommand.js: stand / sit :266-283, doridori :286-320, bangbang :322-337, bingbing :339-354.
await check('motions_are_the_legacy_player_moves', () => {
  assert.deepEqual(MOTIONS, ['sit', 'stand', 'doridori', 'bangbang', 'bingbing']);
  assert.deepEqual(Object.keys(MOTION_POSES), MOTIONS);
  assert.deepEqual([...EMOTION_ACTIONS], [EMOTION_ACTION, MOTION_ACTION]);
  assert.deepEqual([EMOTION_ACTION, MOTION_ACTION], ['social_emotion', 'social_action']);
});

await check('request_exactly_one_emote_or_motion', () => {
  assert.equal(EMOTION_NATIVE_RECEIPT, true);
  assert.deepEqual(normalizeEmotionRequest({ action: 'emotion', emotionId: 80 }, fixedId),
    { commandId: id(9), action: 'social_emotion', payload: { emotionId: 80 } });
  assert.deepEqual(normalizeEmotionRequest({ action: 'emotion', motion: 'sit', commandId: id(3).toUpperCase() }, fixedId),
    { commandId: id(3), action: 'social_action', payload: { motion: 'sit' } });
  for (const motion of MOTIONS) assert.equal(normalizeEmotionRequest({ action: 'emotion', motion }, fixedId).payload.motion, motion);
  for (const emotionId of [34, 81, 999, -1, 3.5, '3', null, undefined, NaN])
    rejects(() => normalizeEmotionRequest({ action: 'emotion', emotionId }, fixedId), 422, 'EMOTION_NOT_ALLOWED');
  for (const motion of ['dance', 'SIT', '', null, 1, 'toString', '__proto__', 'constructor'])
    rejects(() => normalizeEmotionRequest({ action: 'emotion', motion }, fixedId), 422, 'MOTION_NOT_ALLOWED');
  rejects(() => normalizeEmotionRequest({ action: 'emotion', emotionId: 3, motion: 'sit' }, fixedId), 422, 'CHAT_REQUEST_INVALID');
  rejects(() => normalizeEmotionRequest({ action: 'emotion' }, fixedId), 422, 'CHAT_REQUEST_INVALID');
  // An inherited key is not "supplied" (prototype pollution cannot pick a motion).
  rejects(() => normalizeEmotionRequest(Object.assign(Object.create({ motion: 'sit' }), { action: 'emotion' }), fixedId), 422, 'CHAT_REQUEST_INVALID');
  for (const key of ['accountId', 'charId', 'characterId', 'actor', 'sender', 'account', 'char', 'senderCharId'])
    rejects(() => normalizeEmotionRequest({ action: 'emotion', motion: 'sit', [key]: 1 }, fixedId), 422, 'CHAT_IDENTITY_FIELD_FORBIDDEN');
  rejects(() => normalizeEmotionRequest({ action: 'emotion', emotionId: 3, commandId: 'x' }, fixedId), 422, 'invalid_command_id');
  for (const body of [null, [], 'x', { action: 'chat', emotionId: 3 }])
    rejects(() => normalizeEmotionRequest(body, fixedId), 422, 'CHAT_REQUEST_INVALID');
  // Explicit false fails closed before anything else is read.
  rejects(() => normalizeEmotionRequest({ action: 'emotion', motion: 'sit' }, fixedId, false), 501, 'CAPABILITY_NOT_NATIVE');
});

class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
const stateRow = { charId: 150105, accountId: 2000163, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 41 };
const account = { accountId: 2000163, characterId: 150105 };
const submitEnv = (capability = { stateRow, outbound: true, reason: null }, over = {}) => {
  const env = { queued: [], rate: [] };
  env.submit = createEmotionSubmit({ readCapability: async () => capability, enforceRateLimit: (...a) => env.rate.push(a),
    queueCommand: async (...a) => { env.queued.push(a); return { commandId: a[2].commandId, status: 'QUEUED' }; },
    newCommandId: fixedId, HttpError, serverAgentOwner: 'SERVER_AGENT', ...over });
  return env;
};
await check('submit_binds_session_actor_revision_and_server_payload', async () => {
  const env = submitEnv();
  assert.deepEqual(await env.submit(account, { action: 'emotion', emotionId: 21 }),
    { commandId: id(9), status: 'QUEUED', transport: 'persistent_agent_command' });
  assert.deepEqual(await env.submit(account, { action: 'emotion', motion: 'bangbang' }),
    { commandId: id(9), status: 'QUEUED', transport: 'persistent_agent_command' });
  assert.deepEqual(env.queued, [
    [account, 150105, { action: 'social_emotion', commandId: id(9), expectedRevision: 41 }, { emotionId: 21 }],
    [account, 150105, { action: 'social_action', commandId: id(9), expectedRevision: 41 }, { motion: 'bangbang' }],
  ]);
  assert.deepEqual(env.rate, [[2000163, 'emotion'], [2000163, 'emotion']], 'emotes and actions share the social limiter');
});
await check('submit_offline_legacy_closed_and_ratelimit_never_queue', async () => {
  for (const [capability, message] of [
    [{ stateRow, outbound: false, reason: 'CHAT_CHARACTER_OFFLINE' }, 'CHAT_CHARACTER_OFFLINE'],
    [{ stateRow: { ...stateRow, controlOwner: 'OPENKORE' }, outbound: false, reason: 'CAPABILITY_NOT_NATIVE' }, 'LEGACY_OPENKORE_MIGRATION_REQUIRED'],
    [{ stateRow, outbound: false, reason: 'CAPABILITY_NOT_NATIVE' }, 'CAPABILITY_NOT_NATIVE'],
    [{ stateRow: null, outbound: false, reason: 'CHAT_ACTOR_UNAVAILABLE' }, 'CHAT_ACTOR_UNAVAILABLE'],
  ]) {
    const env = submitEnv(capability);
    await assert.rejects(env.submit(account, { action: 'emotion', motion: 'sit' }), (e) => e.statusCode === 409 && e.message === message);
    assert.equal(env.queued.length + env.rate.length, 0);
  }
  const limited = submitEnv(undefined, { enforceRateLimit: () => { throw new Error('訊息發送過快'); } });
  await assert.rejects(limited.submit(account, { action: 'emotion', emotionId: 3 }), /訊息發送過快/);
  assert.equal(limited.queued.length, 0);
  const closed = submitEnv(undefined, { nativeReceipt: false });
  await assert.rejects(closed.submit(account, { action: 'emotion', emotionId: 3 }), (e) => e.statusCode === 501);
  assert.equal(closed.queued.length + closed.rate.length, 0);
});
await check('capability_follows_resident_actor', () => {
  assert.deepEqual(emotionCapability({ outbound: true, reason: null }), { outbound: true, inbound: true, reason: null });
  assert.deepEqual(emotionCapability({ outbound: false, reason: 'CHAT_CHARACTER_OFFLINE' }),
    { outbound: false, inbound: true, reason: 'CHAT_CHARACTER_OFFLINE' });
  assert.equal(emotionCapability(null).outbound, false);
  assert.deepEqual(emotionCapability({ outbound: true }, false), { outbound: false, inbound: false, reason: 'CAPABILITY_NOT_NATIVE' });
  assert.deepEqual(emoteReadiness({ capabilities: { emotion: { outbound: true, inbound: true } }, transportReady: true, prerequisites: true }), { ready: true, code: null });
  assert.equal(emoteReadiness({ capabilities: { emotion: { outbound: true, inbound: true } }, transportReady: false, prerequisites: true }).ready, false);
});

// Pad rules (R3d / R4): hunting hides actions, 常用 = latest 12 newest first and once, cooldown >= animation and >= 2 s.
await check('pad_hunting_hides_actions', () => {
  assert.equal(isHunting('掛機中'), true);
  assert.equal(isHunting('補給中'), true);
  for (const label of ['待機中', '', undefined, '掛機']) assert.equal(isHunting(label), false, String(label));
  assert.deepEqual(PAD_TABS, ['recent', 'emo', 'action', 'text']);
  assert.deepEqual(padTabs(false), PAD_TABS);
  assert.deepEqual(padTabs(true), ['recent', 'emo', 'text']);
  assert.deepEqual(recentShown(['m:sit', 'e:3', 'm:bangbang', 'e:80'], true), ['e:3', 'e:80']);
  assert.deepEqual(recentShown(['m:sit', 'e:3'], false), ['m:sit', 'e:3']);
});
await check('pad_recent_latest_twelve_once', () => {
  assert.equal(RECENT_MAX, 12);
  let list = [];
  for (const key of ['e:0', 'e:1', 'm:sit', 'e:0']) list = recentPush(list, key);
  assert.deepEqual(list, ['e:0', 'm:sit', 'e:1']);
  for (const n of range(15, 33)) list = recentPush(list, `e:${n}`);
  assert.equal(list.length, 12);
  assert.deepEqual(list.slice(0, 2), ['e:33', 'e:32']);
  // Stored junk (old versions, hand edits) is dropped, never drawn.
  assert.deepEqual(recentShown(['e:34', 'e:3.0', 'm:dance', 'x', 7, null, 'e:3', 'e:__proto__'], false), ['e:3']);
  assert.deepEqual(recentShown('not a list', false), []);
  assert.deepEqual(recentPush(['e:34', 'e:1'], 'e:2'), ['e:2', 'e:1']);
});
await check('pad_cooldown_animation_and_native_floor', () => {
  assert.equal(COOLDOWN_FLOOR_MS, 2000);
  assert.equal(cooldownMs(1450), 2000);
  assert.equal(cooldownMs(2600), 2600);
  for (const bad of [undefined, NaN, Infinity, -5]) assert.equal(cooldownMs(bad), 2000, String(bad));
  assert.equal(emoteErrorText('ACTION_RATE_LIMITED'), '動作太快，請稍候再試');
  assert.equal(emoteErrorText('EMOTION_RATE_LIMITED'), '表情使用過快，請稍候再送');
  assert.equal(emoteErrorText('ACTION_BLOCKED_WHILE_HUNTING'), '掛機中無法做動作');
  // Every Native social_action refusal (persistent_agent_reasons.def ACTION_*) has words.
  for (const code of ['ACTION_ALREADY_SITTING', 'ACTION_ALREADY_STANDING', 'ACTION_NOT_ALLOWED', 'ACTION_REJECTED_BY_NATIVE'])
    assert.match(emoteErrorText(code, () => null) ?? '', /[一-鿿]/u, code);
  assert.equal(emoteErrorText('X', (c) => 'other:' + c), 'other:X');
});

await check('dashboard_wiring_routes_emotes_and_actions_through_contract_only', async () => {
  const source = dashboardSourceWithReadRoutes();
  assert.match(source, /import \{EMOTION_ACTIONS, createEmotionSubmit, emotionCapability\} from '\.\/dashboard\/emotion-contract\.mjs';/);
  assert.match(source, /for \(const action of \[\.\.\.GACHA_ACTIONS, \.\.\.EMOTION_ACTIONS\]\) ownershipActions\.add\(action\);/);
  assert.match(source, /CHAT_ACTIONS\.has\(action\) \|\| EMOTION_ACTIONS\.has\(action\)\) \{/);
  assert.match(source, /createEmotionSubmit\(\{ readCapability: readPublicChatCapability, enforceRateLimit: enforceSocialRateLimit, queueCommand: queueOwnershipCommand, newCommandId: randomUUID, HttpError, serverAgentOwner: SERVER_AGENT_OWNER \}\)/);
  assert.match(source, /emotion: emotionCapability\(capability\),/);
  assert.match(source, /await \(body\?\.action === 'emotion' \? submitEmotion : body\?\.action === 'chatroom' \? submitChatroom : submitPublicChat\)\(account, body\)/);
  // No emote ever reaches the chat feed (user 12/06): no emotion reader, the GET hands the plain chat reader over.
  assert.doesNotMatch(source, /createEmotionFeed|withEmotionFeed|emotionFeedSql/);
  assert.match(source, /readSocialFeed\(url\.searchParams\.get\('cursor'\), \(chat\) => readPublicChatFeed\(account, chat\),/);
  const table = await read('ops/ro-stack/command-table.mjs');
  assert.match(table, /const EMOTE = Object\.freeze\(\['social_emotion', 'social_action'\]\);/);
});

await check('chat_log_drops_every_emote_line', async () => {
  const app = await playerPageSource().replace(/\r\n/g, '\n');
  const body = /function isInternalChatEvent\(entry\) \{\n([\s\S]*?)\n\}/.exec(app)[1];
  const isInternalChatEvent = new Function('entry', body);
  assert.equal(isInternalChatEvent({ type: 'emotion', emotionId: 3, message: '*Heart*' }), true);
  assert.equal(isInternalChatEvent({ type: 'chat', message: '@web_sit' }), true);
  assert.equal(isInternalChatEvent({ type: 'chat', message: '大家好 😀' }), false);
  assert.match(app, /events = events\.filter\(\(entry\) => !isInternalChatEvent\(entry\)\);/);
  assert.doesNotMatch(app, /ChatEmotes\?\.text\(|emoteText/);
});

await check('ui_pad_replaces_the_emote_row', async () => {
  const html = await read('ops/ro-stack/dashboard/index.html');
  const channels = await read('ops/ro-stack/dashboard/chat-channels.js');
  const css = await read('ops/ro-stack/dashboard/chat-emotes.css');
  const pad = await read('ops/ro-stack/dashboard/chat-emotes.mjs');
  assert.ok(html.indexOf(`<script type="module" src="${dashboardModuleScriptUrl(html, 'chat-emotes.mjs')}"></script>`) > html.indexOf('/app.js?v='));
  assert.ok(html.indexOf(dashboardAssetUrl('chat-emotes.css')) > html.indexOf('/game-glass.css?v='));
  assert.match(html, /id="emotionToggle"[\s\S]*?aria-controls="chatPad"[\s\S]*?aria-label="表情與動作"/);
  assert.match(html, /<section id="chatPad" class="chat-pad glass-pane hidden" aria-label="表情與動作"><\/section>/);
  assert.doesNotMatch(html, /chat-emote-rail|id="chatSit"|id="emojiToggle"|id="emojiPalette"|id="emotionPalette"/);
  assert.match(channels, /\$\('#emotionToggle'\)\.disabled = !chatTransportReady \|\| !chatPrerequisitesMet\(\);/);
  // Same files Legacy reads, through the existing /ro/client/rbl static route; no emoji stand in for RO emotes.
  assert.equal(SPRITE_FILES.emotion, 'data/sprite/ÀÌÆÑÆ®/emotion');
  assert.match(pad, /const RBL = '\/ro\/client\/rbl\/';/);
  assert.match(pad, /import\('\.\/vendor\/rbl\/Loaders\/Sprite\.js'\), import\('\.\/vendor\/rbl\/Loaders\/Action\.js'\)/);
  // Icons only (R3f): the four tabs carry an svg and an aria-label, no visible words.
  for (const label of ['常用', 'RO 表情', '動作', '文字表情']) assert.ok(pad.includes(`'${label}'`), label);
  assert.doesNotMatch(pad, /冷卻中 \d|點一下|只在探索模式/);
  // Mobile-first: grids by fraction, no fixed widths that could overflow 390px.
  assert.match(css, /grid-template-columns: repeat\(7, minmax\(0, 1fr\)\)/);
  assert.doesNotMatch(css, /(?:^|[^-])width:\s*\d{3,}px/);
});

console.log('EMOTION_CONTRACT_PASS checks=' + checks);
