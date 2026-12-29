import { dashboardSourceWithReadRoutes } from './lib/dashboard-source.mjs';
import assert from 'node:assert/strict';
import { readDashboardTestFile as readFile } from './lib/dashboard-asset-version-test.mjs';
import {
  SYSTEM_MESSAGE_FEED_LIMIT, SYSTEM_MESSAGE_WINDOW_MINUTES, joinSocialCursor, parseSystemMessageRow,
  SYSTEM_MIRROR_HOLD_MS, SYSTEM_MIRROR_WINDOW_MS, selectSystemMessageFeed, splitSocialCursor,
} from '../ops/ro-stack/dashboard/system-message-contract.mjs';
import { GLOBAL_CHAT_ACTION, PUBLIC_CHAT_FEED_LIMIT, PUBLIC_CHAT_WINDOW_MINUTES } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { readGlobalChatMirrors, readSocialFeed, readSystemMessageFeed } from '../ops/ro-stack/persistent-agent/system-message-read-model.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

// G8L-245 system channel feed + per-channel unread counters. No server, no DB.
let checks = 0;
const check = async (name, fn) => { await fn(); checks += 1; console.log('PASS ' + name); };
const facts = (over = {}) => JSON.stringify({ schema: 'pa-system-message-v1', kind: 'broadcast', scope: 'all_client',
  authority: 'rathena.intif_broadcast', message: '伺服器公告', ...over });
const row = (id, at, over) => [String(id), String(at), facts(over)];

await check('limits_reuse_public_chat_values', () => {
  assert.equal(SYSTEM_MESSAGE_FEED_LIMIT, PUBLIC_CHAT_FEED_LIMIT);
  assert.equal(SYSTEM_MESSAGE_WINDOW_MINUTES, PUBLIC_CHAT_WINDOW_MINUTES);
});
await check('row_parse_is_strict', () => {
  assert.deepEqual(parseSystemMessageRow(row(5, 1000)), { id: 5, at: 1000, message: '伺服器公告', authority: 'rathena.intif_broadcast' });
  assert.equal(parseSystemMessageRow(row(5, 1000, { authority: 'rathena.intif_broadcast2' })).id, 5);
  for (const bad of [{ schema: 'x' }, { kind: 'chat' }, { scope: 'map' }, { authority: 'web' }, { message: '' },
    { message: '   ' }, { message: 7 }, { message: 'x'.repeat(766) }])
    assert.equal(parseSystemMessageRow(row(5, 1000, bad)), null);
  assert.equal(parseSystemMessageRow(['0', '1000', facts()]), null);
  assert.equal(parseSystemMessageRow(['x', '1000', facts()]), null);
  assert.equal(parseSystemMessageRow(['5', '0', facts()]), null);
  assert.equal(parseSystemMessageRow(['5', '1000', 'not json']), null);
  // A public chat receipt can never masquerade as a system message.
  assert.equal(parseSystemMessageRow(['5', '1000', JSON.stringify({ schema: 'pa-public-chat-v1', message: 'x' })]), null);
});
// R4c: rAthena agit_controller.txt:75 / agit_main_te.txt:191 English "unoccupied" announce is dropped; others stay.
await check('unoccupied_castle_announce_dropped', () => {
  for (const message of ['The [Neuschwanstein] castle is currently unoccupied.', 'The [Kriemhild] castle is currently unoccupied.',
    'The [Gefn Castle] castle is currently unoccupied.', 'The [Neuschwanstein] castle is currently unoccupied.\n'])
    assert.equal(parseSystemMessageRow(row(9, 1000, { message })), null, message);
  for (const message of ['The [Kriemhild] castle has been conquered by the [Ghost] guild.',
    'The [Kriemhild] castle is occupied by the [Ghost] guild.', 'GM: The [Kriemhild] castle is currently unoccupied.',
    'The [Kriemhild] castle is currently unoccupied. See you at 8!', '城堡目前無人占領'])
    assert.equal(parseSystemMessageRow(row(9, 1000, { message })).message, message.trim(), message);
});
await check('control_characters_removed_markup_kept_as_text', () => {
  assert.equal(parseSystemMessageRow(row(1, 1, { message: 'a\u0007b\nc' })).message, 'a b c');
  assert.equal(parseSystemMessageRow(row(1, 1, { message: '<img src=x onerror=alert(1)>' })).message, '<img src=x onerror=alert(1)>');
});
await check('feed_dedupe_order_bound_and_cursor', () => {
  const rows = [row(3, 3000), row(1, 1000), row(2, 2000), row(1, 1000), row(9, 9000, { kind: 'x' })];
  const first = selectSystemMessageFeed(rows, null);
  assert.deepEqual(first.events.map((e) => e.commandId), ['system-1', 'system-2', 'system-3']);
  assert.deepEqual(first.events[0], { type: 'system', channel: 'system', sender: '系統', message: '伺服器公告', at: 1000, commandId: 'system-1' });
  assert.equal(first.cursor, 3);
  const delta = selectSystemMessageFeed([...rows, row(4, 4000)], first.cursor);
  assert.deepEqual(delta.events.map((e) => e.commandId), ['system-4']);
  const idle = selectSystemMessageFeed(rows, 4);
  assert.deepEqual(idle.events, []);
  assert.equal(idle.cursor, 4);
  assert.equal(selectSystemMessageFeed([], null).cursor, 0);
  assert.deepEqual(selectSystemMessageFeed([row(1, 1)], 0).events.map((e) => e.commandId), ['system-1']);
  const many = Array.from({ length: 150 }, (_, i) => row(i + 1, 1000 + i));
  const newest = selectSystemMessageFeed(many, null);
  assert.equal(newest.events.length, 120);
  assert.equal(newest.events[0].commandId, 'system-31');
  const oldestFirst = selectSystemMessageFeed(many, 0);
  assert.equal(oldestFirst.events.length, 120);
  assert.equal(oldestFirst.cursor, 120);
});
await check('combined_cursor_round_trip_and_legacy_cursor', () => {
  const chat = '1700000000000.00000001-0000-4000-8000-000000000000';
  assert.deepEqual(splitSocialCursor(joinSocialCursor(chat, 42)), { chat, system: 42 });
  assert.deepEqual(splitSocialCursor(chat), { chat, system: null });
  assert.deepEqual(splitSocialCursor(null), { chat: null, system: null });
  assert.deepEqual(splitSocialCursor(`${chat}~x1`), { chat, system: null });
  assert.match(joinSocialCursor(chat, 42), /^[0-9a-f.~-]+$/);
});

// Server read model with SQL doubles, plus the dashboard.mjs route source.
const source = dashboardSourceWithReadRoutes();
const db = (env) => ({ sql: async (q) => { env.sql.push(q); if (env.error) throw env.error; return env.rows; },
  decodeHexText: (h) => Buffer.from(h, 'hex').toString('utf8') });
const reader = (env) => (cursor) => readSystemMessageFeed(cursor, db(env));
const hex = (t) => Buffer.from(t, 'utf8').toString('hex').toUpperCase();
await check('system_query_bounded_and_windowed', async () => {
  const env = { sql: [], rows: [['7', '7000', hex(facts())].join('\t'), ['6', '6000', hex(facts({ message: '維護' }))].join('\t')].join('\n') };
  const first = await reader(env)(null);
  assert.equal(first.available, true);
  assert.deepEqual(first.events.map((e) => e.message), ['維護', '伺服器公告']);
  assert.match(env.sql[0], /FROM persistent_agent_system_message m WHERE m\.occurred_at>=CURRENT_TIMESTAMP\(3\)-INTERVAL 30 MINUTE ORDER BY m\.cursor DESC LIMIT 120;$/);
  env.rows = '';
  const delta = await reader(env)(7);
  assert.equal(delta.cursor, 7);
  assert.match(env.sql[1], /AND m\.cursor>7 ORDER BY m\.cursor ASC LIMIT 120;$/);
});
await check('missing_read_model_fails_closed_other_errors_propagate', async () => {
  const missing = await reader({ sql: [], error: new Error("Table 'ragnarok.persistent_agent_system_message' doesn't exist") })(3);
  assert.deepEqual(missing, { available: false, reason: 'SYSTEM_FEED_UNAVAILABLE', cursor: 3, events: [] });
  await assert.rejects(reader({ sql: [], error: new Error('connection lost') })(null), /connection lost/);
});
await check('social_feed_merges_chat_and_system_by_time', async () => {
  const chatCursor = '2000.00000002-0000-4000-8000-000000000000';
  const chatFeed = (reset) => async (c) => ({ reset, cursor: reset ? chatCursor : c,
    events: reset ? [{ type: 'chat', channel: 'public', at: 2000, commandId: 'c2' }] : [] });
  const env = { sql: [], rows: [['5', '1500', hex(facts())].join('\t'), ['6', '2500', hex(facts())].join('\t')].join('\n') };
  const first = await readSocialFeed(null, chatFeed(true), db(env));
  assert.equal(first.reset, true);
  assert.equal(first.cursor, chatCursor + '~6');
  assert.deepEqual(first.events.map((e) => e.commandId), ['system-5', 'c2', 'system-6']);
  assert.deepEqual(first.systemText, { outbound: false, inbound: true, reason: null });
  assert.match(env.sql[0], /DESC LIMIT 120;$/);
  env.rows = '';
  const delta = await readSocialFeed(first.cursor, chatFeed(false), db(env));
  assert.equal(delta.reset, false);
  assert.equal(delta.cursor, chatCursor + '~6');
  assert.match(env.sql[1], /AND m\.cursor>6 ORDER BY m\.cursor ASC/);
  // An invalid chat cursor resets the browser feed, so the system window restarts.
  await readSocialFeed('bogus~6', chatFeed(true), db(env));
  assert.match(env.sql[2], /DESC LIMIT 120;$/);
  // Pre-G8L-245 cursor (chat only) keeps chat delta and starts the system window.
  await readSocialFeed(chatCursor, chatFeed(false), db(env));
  assert.match(env.sql[3], /DESC LIMIT 120;$/);
  const missing = await readSocialFeed(first.cursor, chatFeed(false), db({ sql: [], error: new Error("Table 'x.persistent_agent_system_message' doesn't exist") }));
  assert.deepEqual(missing.systemText, { outbound: false, inbound: false, reason: 'SYSTEM_FEED_UNAVAILABLE' });
  assert.equal(missing.cursor, chatCursor + '~6');
});
// G8L-239: a Native global chat line is mirrored into system messages by G8L-245
// (same intif_broadcast2 text "<sender> : <message>"); the Web feed shows it once.
const b2 = (id, at, message) => row(id, at, { authority: 'rathena.intif_broadcast2', message });
const mirror = (sender, message, at) => ({ sender, message, at });
const OLD = 1_000_000; // far older than the hold window
await check('global_mirror_suppressed_once_genuine_broadcast_kept', () => {
  const rows = [b2(1, OLD, 'TEST_PLAYER : hello world'), b2(2, OLD + 10, '維護五分鐘後開始'),
    row(3, OLD + 20, { message: 'TEST_PLAYER : hello world' })];
  const out = selectSystemMessageFeed(rows, null, undefined, { mirrors: [mirror('TEST_PLAYER', 'hello world', OLD + 500)], now: OLD + 1e6 });
  // The legacy-authority row has the same text but is not an intif_broadcast2 mirror: still shown.
  assert.deepEqual(out.events.map((e) => e.commandId), ['system-2', 'system-3']);
  assert.equal(out.cursor, 3);
  // Without the global feed enabled the mirror is the only copy and stays visible.
  assert.deepEqual(selectSystemMessageFeed(rows, null).events.map((e) => e.commandId), ['system-1', 'system-2', 'system-3']);
});
await check('global_mirror_one_receipt_hides_one_row_only', () => {
  const rows = [b2(1, OLD, 'A : hi'), b2(2, OLD + 5, 'A : hi')];
  const one = selectSystemMessageFeed(rows, null, undefined, { mirrors: [mirror('A', 'hi', OLD)], now: OLD + 1e6 });
  assert.deepEqual(one.events.map((e) => e.commandId), ['system-2']);
  const two = selectSystemMessageFeed(rows, null, undefined, { mirrors: [mirror('A', 'hi', OLD), mirror('A', 'hi', OLD + 5)], now: OLD + 1e6 });
  assert.deepEqual(two.events, []);
  assert.equal(two.cursor, 2);
});
await check('global_mirror_requires_sender_text_and_time_window', () => {
  const at = (n) => selectSystemMessageFeed([b2(1, OLD, 'A : hi')], null, undefined, { mirrors: [n], now: OLD + 1e6 }).events.length;
  assert.equal(at(mirror('A', 'hi', OLD + SYSTEM_MIRROR_WINDOW_MS)), 0);
  assert.equal(at(mirror('A', 'hi', OLD + SYSTEM_MIRROR_WINDOW_MS + 1)), 1);
  assert.equal(at(mirror('B', 'hi', OLD)), 1);
  assert.equal(at(mirror('A', 'hello', OLD)), 1);
  // Native cuts the packet at 254 bytes.
  const long = 'x'.repeat(300), cut = ('A : ' + long).slice(0, 254);
  assert.equal(selectSystemMessageFeed([b2(1, OLD, cut)], null, undefined, { mirrors: [mirror('A', long, OLD)], now: OLD + 1e6 }).events.length, 0);
});
await check('global_mirror_young_unmatched_row_is_held_without_losing_order_or_cursor', () => {
  const now = OLD + 100000;
  const rows = [b2(1, now - SYSTEM_MIRROR_HOLD_MS - 1, '公告甲'), b2(2, now - 100, 'A : hi'), b2(3, now - SYSTEM_MIRROR_HOLD_MS - 2, '公告乙')];
  // Receipt not confirmed yet: row 2 (and later row 3) wait; the cursor stops before them.
  const early = selectSystemMessageFeed(rows, 0, undefined, { mirrors: [], now });
  assert.deepEqual(early.events.map((e) => e.commandId), ['system-1']);
  assert.equal(early.cursor, 1);
  // The receipt arrives: the mirror is dropped, the later broadcast follows in order.
  const later = selectSystemMessageFeed(rows, early.cursor, undefined, { mirrors: [mirror('A', 'hi', now - 80)], now });
  assert.deepEqual(later.events.map((e) => e.commandId), ['system-3']);
  assert.equal(later.cursor, 3);
  // No receipt ever: released after the hold window, nothing is lost.
  const expired = selectSystemMessageFeed(rows, early.cursor, undefined, { mirrors: [], now: now + SYSTEM_MIRROR_HOLD_MS + 1 });
  assert.deepEqual(expired.events.map((e) => e.commandId), ['system-2', 'system-3']);
  // Everything held on a first read keeps the cursor at its start.
  assert.equal(selectSystemMessageFeed([b2(1, now, 'A : hi')], null, undefined, { mirrors: [], now }).cursor, 0);
});
await check('social_feed_shows_global_line_once_and_keeps_chat_cursor', async () => {
  const globalFacts = JSON.stringify({ schema: 'pa-global-chat-v1', channel: 'global', scope: 'server',
    accountId: 2000163, charId: 150105, sender: 'TEST_PLAYER', map: 'g8l_hub', message: 'hello world', mapServerUsers: 3,
    serverUsers: 7, authority: 'rathena.intif_broadcast2' });
  const cmd = '00000009-0000-4000-8000-000000000000';
  const chatCursor = `${OLD + 100}.${cmd}`;
  const chatEvent = { type: 'chat', channel: 'global', sender: 'TEST_PLAYER', message: 'hello world', at: OLD + 100, commandId: cmd };
  const env = { sql: [] };
  const dbq = { sql: async (q) => {
    env.sql.push(q);
    return /persistent_agent_command/.test(q)
      ? [cmd, '150105', String(OLD + 100), hex(globalFacts), 'social_global'].join('\t')
      : [['5', String(OLD + 50), hex(facts({ authority: 'rathena.intif_broadcast2', message: 'TEST_PLAYER : hello world' }))].join('\t'),
        ['6', String(OLD + 200), hex(facts({ authority: 'rathena.intif_broadcast2', message: '管理員公告' }))].join('\t')].join('\n');
  }, decodeHexText: (h) => Buffer.from(h, 'hex').toString('utf8') };
  const chatFeed = async () => ({ reset: true, cursor: chatCursor, events: [chatEvent] });
  const feed = await readSocialFeed(null, chatFeed, dbq, true);
  assert.deepEqual(feed.events.map((e) => e.commandId), [cmd, 'system-6']);
  assert.equal(feed.cursor, chatCursor + '~6');
  assert.match(env.sql.find((q) => /persistent_agent_command/.test(q)), /c\.action='social_global' AND c\.command_status='CONFIRMED'/);
  // Flag off: no receipt query, the mirror remains the only copy.
  env.sql.length = 0;
  const off = await readSocialFeed(null, chatFeed, dbq, false);
  assert.deepEqual(off.events.map((e) => e.commandId).sort(), [cmd, 'system-5', 'system-6'].sort());
  assert.equal(env.sql.some((q) => /persistent_agent_command/.test(q)), false);
  assert.equal((await readGlobalChatMirrors(dbq)).length, 1);
});
await check('route_uses_social_feed_without_breaking_chat', () => {
  const get = source.slice(source.indexOf("url.pathname === '/api/social' && request.method === 'GET'"),
    source.indexOf("url.pathname === '/api/social' && request.method === 'POST'"));
  // G8L-239: the chat reader is wrapped by the emotion feed (a no-op until Native emotion receipts).
  assert.match(get, /readSocialFeed\(url\.searchParams\.get\('cursor'\), \(chat\) => readPublicChatFeed\(account, chat\), \{ sql, decodeHexText \}, enabledChatActions\(\)\.includes\(GLOBAL_CHAT_ACTION\)\)/);
  assert.match(get, /cursor: feed\.cursor,\n\s*reset: feed\.reset,\n\s*events: feed\.events,/);
  assert.match(get, /systemText: feed\.systemText/);
  // System text is read-only: POST still accepts only public chat.
  assert.doesNotMatch(source.slice(source.indexOf("url.pathname === '/api/social' && request.method === 'POST'"),
    source.indexOf("url.pathname === '/api/social/voice' && request.method === 'POST'")), /system/i);
});
await check('frontend_renders_system_rows_as_text', async () => {
  const app = (await playerPageSource()).replace(/\r\n/g, '\n');
  // #135 moved the channel table out of app.js.
  assert.match((await readFile('ops/ro-stack/dashboard/chat-channels.js', 'utf8')).replace(/\r\n/g, '\n'), /system: \{ label: '系統訊息', readonly: true \}/);
  assert.match(app, /const query = socialCursor === null \? '' : `\?cursor=\$\{socialCursor\}`/);
  const node = app.slice(app.indexOf('function socialNode('), app.indexOf('function isInternalChatEvent('));
  assert.match(node, /message\.textContent = entry\.message;/);
  assert.doesNotMatch(node, /innerHTML/);
  const html = await readFile('ops/ro-stack/dashboard/index.html', 'utf8');
  assert.ok(html.indexOf((await import('./lib/dashboard-asset-version-test.mjs')).dashboardAssetUrl('chat-unread.js')+'"') > html.indexOf('/app.js?v='));
  assert.match(html, /data-chat-channel="system"/);
});

// chat-unread.js with minimal DOM doubles.
const unreadSource = await readFile('ops/ro-stack/dashboard/chat-unread.js', 'utf8');
function node(classes = [], data = {}) {
  const el = { nodeType: 1, dataset: { ...data }, hidden: false, children: [], attrs: {},
    classes: new Set(classes), textContent: '' };
  el.classList = { contains: (c) => el.classes.has(c), add: (c) => el.classes.add(c), remove: (c) => el.classes.delete(c) };
  el.append = (child) => { el.children.push(child); child.parent = el; };
  el.remove = () => { if (el.parent) el.parent.children = el.parent.children.filter((c) => c !== el); };
  el.setAttribute = (k, v) => { el.attrs[k] = v; };
  el.querySelector = (sel) => sel === '.chat-unread' ? el.children.find((c) => c.className === 'chat-unread') ?? null : null;
  return el;
}
function unreadHarness({ intersection = true } = {}) {
  const channels = ['all', 'public', 'private', 'party', 'system'];
  const tabs = channels.map((c, i) => node(i === 0 ? ['active'] : [], { chatChannel: c }));
  const tabStrip = node();
  tabStrip.querySelector = (sel) => {
    if (sel === '[data-chat-channel].active') return tabs.find((t) => t.classes.has('active')) ?? null;
    const m = /data-chat-channel="([^"]+)"/.exec(sel);
    return m ? tabs.find((t) => t.dataset.chatChannel === m[1]) ?? null : null;
  };
  tabStrip.querySelectorAll = () => tabs;
  const feed = node(['chat-feed']);
  const observers = [], intersections = [], listeners = {};
  const doc = { visibilityState: 'visible',
    getElementById: (id) => ({ chatFeed: feed, chatChannels: tabStrip })[id],
    createElement: () => node(), addEventListener: (type, cb) => { listeners[type] = cb; } };
  class MutationObserver { constructor(cb) { this.cb = cb; observers.push(this); } observe(target, opts) { this.target = target; this.opts = opts; } }
  class IntersectionObserver { constructor(cb) { this.cb = cb; intersections.push(this); } observe() {} }
  const win = intersection ? { IntersectionObserver } : {};
  new Function('document', 'window', 'MutationObserver', 'IntersectionObserver', 'CSS', 'Node', unreadSource)(
    doc, win, MutationObserver, IntersectionObserver, { escape: (s) => s }, { TEXT_NODE: 3, ELEMENT_NODE: 1 });
  const feedObserver = observers.find((o) => o.target === feed), tabObserver = observers.find((o) => o.target === tabStrip);
  const h = {
    tabs, doc, listeners,
    badge: (c) => tabs.find((t) => t.dataset.chatChannel === c).querySelector('.chat-unread')?.textContent ?? '',
    onScreen: (value) => intersections[0]?.cb([{ isIntersecting: value }]),
    add: (...rows) => feedObserver.cb([{ addedNodes: rows, removedNodes: [] }]),
    reset: (...rows) => feedObserver.cb([{ addedNodes: [], removedNodes: [{ nodeType: 3 }] }, { addedNodes: rows, removedNodes: [] }]),
    select: (c) => { tabs.forEach((t) => (t.dataset.chatChannel === c ? t.classes.add('active') : t.classes.delete('active'))); tabObserver.cb([]); },
  };
  return h;
}
const line = (channel, ...extra) => node(['chat-line', ...extra], { chatChannel: channel });
await check('unread_counts_per_channel_and_total_when_feed_off_screen', () => {
  const h = unreadHarness();
  h.onScreen(false);
  h.add(line('public'), line('system'), line('system'));
  assert.equal(h.badge('public'), '1');
  assert.equal(h.badge('system'), '2');
  assert.equal(h.badge('all'), '3');
  assert.equal(h.tabs[4].querySelector('.chat-unread').attrs['aria-label'], '2 則未讀');
});
await check('viewing_a_tab_clears_it_and_all_clears_every_channel', () => {
  const h = unreadHarness();
  h.onScreen(true);
  h.select('public');
  h.add(line('public'), line('system'), line('party'));
  assert.equal(h.badge('public'), '');
  assert.equal(h.badge('system'), '1');
  assert.equal(h.badge('all'), '2');
  h.select('system');
  assert.equal(h.badge('system'), '');
  assert.equal(h.badge('party'), '1');
  assert.equal(h.badge('all'), '1');
  h.select('all');
  assert.equal(h.badge('party'), '');
  assert.equal(h.badge('all'), '');
});
await check('history_reset_own_pending_error_and_hidden_tabs_never_unread', () => {
  const h = unreadHarness();
  h.onScreen(false);
  h.reset(line('public'), line('system'));
  assert.equal(h.badge('all'), '');
  h.add(line('public', 'own'), line('public', 'pending'), line('public', 'error'), node(['chat-empty']), line('trade'));
  assert.equal(h.badge('all'), '');
  h.tabs[3].hidden = true;
  h.add(line('party'), line('private'));
  assert.equal(h.badge('all'), '1');
  h.add(line('system'));
  h.reset();
  assert.equal(h.badge('all'), '');
});
await check('returning_to_the_feed_or_page_clears_the_active_tab', () => {
  const h = unreadHarness();
  h.onScreen(false);
  h.add(line('public'), line('system'));
  h.onScreen(true);
  assert.equal(h.badge('all'), '');
  h.doc.visibilityState = 'hidden';
  h.add(line('system'));
  assert.equal(h.badge('system'), '1');
  h.doc.visibilityState = 'visible';
  h.listeners.visibilitychange();
  assert.equal(h.badge('system'), '');
  const many = unreadHarness();
  many.onScreen(false);
  many.add(...Array.from({ length: 120 }, () => line('public')));
  assert.equal(many.badge('public'), '99+');
});
await check('unread_module_stays_out_of_app_js', async () => {
  const app = await playerPageSource();
  assert.doesNotMatch(app, /chat-unread/);
  assert.doesNotMatch(unreadSource, /innerHTML|fetch\(|localStorage/);
});

console.log('SYSTEM_MESSAGE_CONTRACT_PASS checks=' + checks);
