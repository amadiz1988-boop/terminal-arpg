// G8L-211 P-SOCIAL S0 (offline): one visibility rule for the social feed GET and push.
// socialRowEligible + the contract selectors decide who sees a row; the SQL is viewer independent and
// concurrent readers share it. Real-SQL counterpart: scripts/test-social-feed-newest.mjs (isolated MariaDB).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  advanceFeedCursor, createSharedQuery, createSocialFeedReader, createSocialVoiceRows, feedOrReenter, parseSocialRows, socialCommandFeedSql,
  socialEventFor, socialFeedScan, socialRowColumnsSql, socialRowEligible, socialRowJoinSql, socialVoiceFeedSql,
} from '../ops/ro-stack/dashboard/social-feed-rows.mjs';
import {
  PUBLIC_CHAT_EMPTY_CURSOR, enabledChatActions, selectChatEvents, selectPublicChatFeed,
} from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { selectVoiceEvents, selectVoiceFeed } from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import * as voiceServiceModule from '../ops/ro-stack/voice-message-service.mjs';
import { resolveVoiceLimits } from '../ops/ro-stack/config/voice-limits.mjs';

const id = (n) => n.toString(16).padStart(8, '0') + '-0000-4000-8000-000000000000';
const hex = (t) => Buffer.from(t, 'utf8').toString('hex').toUpperCase();
const decodeHexText = (h) => Buffer.from(h, 'hex').toString('utf8');
const publicReceipt = (sender, recipients, message) => JSON.stringify({ schema: 'pa-public-chat-v1', channel: 'public', scope: 'area',
  authority: 'rathena.clif_GlobalMessage', charId: sender, accountId: 9000 + sender, sender: 'P' + sender, map: 'prontera', message, recipients });
const whisperReceipt = (sender, target, message) => JSON.stringify({ schema: 'pa-whisper-chat-v1', channel: 'whisper', scope: 'whisper',
  authority: 'rathena.clif_wis_message', charId: sender, accountId: 9000 + sender, sender: 'P' + sender, map: 'prontera', message,
  target: 'P' + target, targetCharId: target, recipients: [target] });
// One output line of socialRowColumnsSql('chat').
const chatLine = ({ n, sender, action = 'social_public', receipt, status = 'CONFIRMED', resident = '1', fresh = '1', at = 1000 + n }) =>
  [id(n), String(sender), String(at), receipt === null ? 'NULL' : hex(receipt), action, status, resident, fresh].join('\t');
const actions = enabledChatActions();
const { createVoiceMessageService } = voiceServiceModule;

test('eligibility is the pre-S0 GET WHERE, condition by condition', () => {
  const row = (over) => parseSocialRows('chat', chatLine({ n: 1, sender: 150200, receipt: publicReceipt(150200, [150105], 'x'), ...over }), decodeHexText)[0];
  const ok = (over, viewer = 150105) => socialRowEligible('chat', row(over), viewer, { actions });
  assert.equal(ok({}), true);
  assert.equal(ok({ status: 'QUEUED' }), false);
  assert.equal(ok({ status: 'REJECTED' }), false);
  assert.equal(ok({ receipt: null }), false); // result_json IS NOT NULL
  assert.equal(ok({ fresh: '0' }), false); // 30 minute window
  assert.equal(ok({ action: 'social_party' }), false); // channel closed
  assert.equal(ok({ resident: '0' }), false); // offline sender, other viewer
  assert.equal(ok({ resident: '0' }, 150200), true); // the viewer's own line
  assert.equal(ok({ resident: 'NULL' }, 150200), false); // no live status row (pre-S0 inner join)
  const voice = (over = {}) => parseSocialRows('voice', [id(2), '150200', '2000', hex('{}'), 'social_voice', 'CONFIRMED', id(3), '150200', '5000']
    .map((value, i) => over[i] ?? value).join('\t'), decodeHexText)[0];
  assert.equal(socialRowEligible('voice', voice(), 150105, { since: 5000 }), true);
  assert.equal(socialRowEligible('voice', voice(), 150105, { since: 5001 }), false);
  assert.equal(socialRowEligible('voice', voice({ 6: 'NULL' }), 150105, { since: 0 }), false); // no stored clip row
  assert.equal(socialRowEligible('voice', voice({ 4: 'social_public' }), 150105, { since: 0 }), false);
  assert.equal(socialRowEligible('voice', voice({ 5: 'REJECTED' }), 150105, { since: 0 }), false);
});

test('GET selection == push decision == pre-S0 selection: 200 receipts x 20 viewers', async () => {
  const viewers = Array.from({ length: 20 }, (_, i) => 150101 + i);
  const people = [...viewers, 150201, 150202, 150203];
  let seed = 7;
  const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const lines = Array.from({ length: 200 }, (_, n) => {
    const sender = people[rand(people.length)], recipients = people.filter((p) => p !== sender && rand(3) === 0);
    const kind = rand(12);
    const receipt = kind === 0 ? whisperReceipt(sender, viewers[rand(20)], 'w' + n) : kind === 1 ? null : kind === 2 ? '{"schema":"x"'
      : publicReceipt(sender, recipients, 'm' + n);
    return chatLine({ n: n + 1, sender, receipt, action: kind === 0 ? 'social_whisper' : kind === 3 ? 'social_party' : 'social_public',
      status: kind === 4 ? 'REJECTED' : 'CONFIRMED', resident: kind === 5 ? '0' : kind === 6 ? 'NULL' : '1', fresh: kind === 7 ? '0' : '1' });
  });
  const output = lines.join('\n');
  const reader = createSocialFeedReader({ sql: async () => output, decodeHexText });
  const rows = parseSocialRows('chat', output, decodeHexText);
  let compared = 0;
  for (const viewer of [...viewers, 150201]) {
    const got = await reader.commandRows(viewer, null, actions);
    const get = selectChatEvents(got.chat, viewer, null);
    const push = rows.map((row) => socialEventFor('chat', row, viewer, { actions })).filter(Boolean)
      .sort((a, b) => a.at - b.at || (a.commandId < b.commandId ? -1 : 1)).slice(-120);
    assert.deepEqual(get.events, push, 'viewer ' + viewer);
    // Pre-S0: SQL kept CONFIRMED, result present, window, enabled action, (resident OR sender = viewer, with a status row).
    const legacyRows = rows.filter((row) => row.status === 'CONFIRMED' && row.text !== null && row.fresh && actions.includes(row.action) &&
      (row.resident === 1 || (row.resident !== null && row.charId === viewer))).map((row) => row.tuple);
    assert.deepEqual(get, selectPublicChatFeed(legacyRows, viewer, null), 'legacy ' + viewer);
    compared += get.events.length;
  }
  assert.ok(compared > 100, 'enough visible events compared: ' + compared);
});

test('output never carries recipients or another character identity', async () => {
  const output = chatLine({ n: 1, sender: 150200, receipt: publicReceipt(150200, [150105, 150106], 'hi') });
  const reader = createSocialFeedReader({ sql: async () => output, decodeHexText });
  const feed = selectChatEvents((await reader.commandRows(150105, null, actions)).chat, 150105, null);
  assert.deepEqual(Object.keys(feed.events[0]).sort(), ['at', 'channel', 'commandId', 'map', 'message', 'own', 'sender', 'type']);
  const pushed = socialEventFor('chat', parseSocialRows('chat', output, decodeHexText)[0], 150105, { actions });
  assert.deepEqual(pushed, feed.events[0]);
  assert.equal(/recipients|150106|9150200|accountId|charId/.test(JSON.stringify(feed)), false);
});

test('SQL: newest window without cursor, cursor pushdown with one, no viewer anywhere, push by primary key', () => {
  const newest = socialCommandFeedSql(['social_public', 'social_whisper']);
  assert.match(newest, /ORDER BY c\.confirmed_at DESC,c\.command_id DESC LIMIT 600;$/);
  assert.match(newest, /FROM persistent_agent_live_status s STRAIGHT_JOIN persistent_agent_command c FORCE INDEX \(ix_agent_command_pending\)/);
  assert.doesNotMatch(newest, /s\.resident=1 OR|s\.char_id=\d/);
  const after = socialCommandFeedSql(['social_public'], { at: 1234, commandId: id(5) });
  assert.match(after, /ROUND\(UNIX_TIMESTAMP\(c\.confirmed_at\)\*1000\)>1234 OR \(ROUND\(UNIX_TIMESTAMP\(c\.confirmed_at\)\*1000\)=1234 AND c\.command_id>'00000005-0000-4000-8000-000000000000'\)/);
  assert.match(after, /ORDER BY c\.confirmed_at,c\.command_id LIMIT 600;$/);
  assert.doesNotMatch(socialCommandFeedSql(["social_public'); DROP TABLE x; --"]), /DROP/);
  assert.match(socialVoiceFeedSql(1000), /WHERE v\.created_at>=1000 AND c\.action='social_voice'.* ORDER BY c\.confirmed_at DESC,c\.command_id DESC LIMIT 600;$/);
  assert.equal(socialRowColumnsSql('chat').split(',').length >= 8, true);
  assert.match(socialRowJoinSql('chat'), /^LEFT JOIN persistent_agent_live_status s ON s\.char_id=c\.char_id$/);
  assert.match(socialRowJoinSql('voice'), /^LEFT JOIN web_social_voice v ON v\.command_id=c\.command_id AND v\.char_id=c\.char_id$/);
});

test('shared query: same-turn readers share one query; a later reader never gets an older result; errors reach all', async () => {
  const started = [];
  const sql = (text) => new Promise((resolve, reject) => started.push({ text, resolve, reject }));
  const shared = createSharedQuery(sql);
  const a = [1, 2, 3].map(() => shared('k', () => ({ text: 'q' })));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(started.length, 1);
  const late = [shared('k', () => ({ text: 'q' })), shared('k', () => ({ text: 'q' }))]; // arrive while the first runs
  await Promise.resolve();
  assert.equal(started.length, 1, 'the late readers wait for the running query');
  started[0].resolve('first');
  assert.deepEqual((await Promise.all(a)).map((r) => r.output), ['first', 'first', 'first']);
  for (let i = 0; i < 5 && started.length < 2; i += 1) await Promise.resolve();
  assert.equal(started.length, 2, 'one new query for all late readers');
  started[1].reject(new Error('DB_DOWN'));
  const settled = await Promise.allSettled(late);
  assert.deepEqual(settled.map((r) => r.reason?.message), ['DB_DOWN', 'DB_DOWN']);
  const again = shared('k', () => ({ text: 'q' }));
  for (let i = 0; i < 5 && started.length < 3; i += 1) await Promise.resolve();
  started[2].resolve('third');
  assert.equal((await again).output, 'third');
  const other = shared('other', () => ({ text: 'q2' }));
  for (let i = 0; i < 5 && started.length < 4; i += 1) await Promise.resolve();
  assert.equal(started[3].text, 'q2', 'different keys never share');
  started[3].resolve('');
  await other;
});

test('20 concurrent chat readers: 1 SQL, per-viewer results, rows parsed once', async () => {
  let queries = 0, decodes = 0;
  const output = Array.from({ length: 50 }, (_, n) => chatLine({ n: n + 1, sender: 150200, receipt: publicReceipt(150200, [150101 + (n % 20)], 'x' + n) })).join('\n');
  const reader = createSocialFeedReader({ sql: async () => { queries += 1; return output; }, decodeHexText: (h) => { decodes += 1; return decodeHexText(h); } });
  const feeds = await Promise.all(Array.from({ length: 20 }, (_, i) => reader.commandRows(150101 + i, null, actions)));
  assert.equal(queries, 1);
  assert.equal(decodes, 50);
  assert.deepEqual(feeds.map((f, i) => selectChatEvents(f.chat, 150101 + i, null).events.length), Array.from({ length: 20 }, (_, i) => (i < 10 ? 3 : 2)));
});

test('voice: service feed reads the shared newest window; selection unchanged', async () => {
  const config = { verified: true, retentionMs: 86400000, ...resolveVoiceLimits({}) };
  const now = 10_000_000;
  const voiceReceipt = (n, recipients) => JSON.stringify({ schema: 'pa-voice-v1', channel: 'public', scope: 'area',
    authority: 'rathena.persistent_agent.voice_area', charId: 150200, accountId: 1, sender: 'P', map: 'prontera',
    voiceId: id(100 + n), durationMs: 1000, recipients });
  const lines = [1, 2, 3].map((n) => [id(n), '150200', String(1000 + n), hex(voiceReceipt(n, n === 2 ? [150999] : [150105])), 'social_voice', 'CONFIRMED',
    id(100 + n), '150200', String(now - 1000)].join('\t')).join('\n');
  const statements = [];
  const service = createVoiceMessageService({ sql: async (text) => { statements.push(text); return /FORCE INDEX \(created_idx\)/.test(text) ? lines : ''; },
    decodeHexText, voiceRoot: '.', readPublicChatCapability: async () => ({ outbound: true, reason: null }), json: () => {}, fs: {},
    runtimeMode: 'isolated-test', now: () => now, config });
  const feeds = await Promise.all(Array.from({ length: 20 }, () => service.feed({ accountId: 2000, characterId: 150105 }, null)));
  assert.equal(statements.filter((text) => /FORCE INDEX \(created_idx\).*command_status='CONFIRMED'/.test(text)).length, 1);
  assert.match(statements[0], /FORCE INDEX \(created_idx\)/, 'the shared feed read is requested before any per-viewer read');
  assert.deepEqual(feeds[0].events.map((e) => e.voiceId), [id(101), id(103)]);
  const rows = createSocialVoiceRows({ sql: async () => lines, decodeHexText, since: () => now - 60000, maxDurationMs: config.maxDurationMs });
  const tuples = parseSocialRows('voice', lines, decodeHexText).map((row) => row.tuple);
  assert.deepEqual(selectVoiceEvents((await rows(150105, null)).clips, 150105, null, { config, now }), selectVoiceFeed(tuples, 150105, null, { config, now }));
});

// #266 M1/M3: hidden rows never hold the cursor in place (real-SQL counterpart: S0-8/S0-9/S0-14/S0-15 in test-social-feed-newest.mjs).
test('cursor advance: to the last scanned row whenever every visible row up to it was returned, never past an unreturned one', async () => {
  const hidden = (n) => chatLine({ n, sender: 150200, receipt: publicReceipt(150200, [150999], 'h' + n) });
  const mine = (n) => chatLine({ n, sender: 150200, receipt: publicReceipt(150200, [150105], 'v' + n) });
  const read = async (lines, cursor) => {
    const reader = createSocialFeedReader({ sql: async () => lines.join('\n'), decodeHexText });
    const rows = await reader.commandRows(150105, cursor, actions);
    return advanceFeedCursor(selectChatEvents(rows.chat, 150105, cursor), cursor, rows.scan);
  };
  const key = (n) => `${1000 + n}.${id(n)}`;
  const full = Array.from({ length: 600 }, (_, i) => hidden(11 + i));
  // No cursor, nothing visible: the newest scanned row, not the empty cursor.
  assert.equal((await read(full, null)).cursor, key(610));
  assert.equal((await read([], null)).cursor, PUBLIC_CHAT_EMPTY_CURSOR);
  // Cursor read, full LIMIT, fewer events than the feed limit: last scanned row.
  assert.equal((await read(full, key(10))).cursor, key(610));
  const someMine = full.map((line, i) => (i % 100 === 0 ? mine(11 + i) : line));
  const feed = await read(someMine, key(10));
  assert.deepEqual(feed.events.map((e) => e.message), ['v11', 'v111', 'v211', 'v311', 'v411', 'v511']);
  assert.equal(feed.cursor, key(610));
  // Not a full LIMIT: the SQL saw everything after the cursor and every visible row was returned: last scanned row (#266 M3),
  // so the next read only re-enters when 600 rows really arrived after this read.
  assert.equal((await read(full.slice(0, 599), key(10))).cursor, key(609));
  // The feed limit was reached: visible rows may remain in the scan, the cursor is the last returned event.
  const allMine = Array.from({ length: 600 }, (_, i) => mine(11 + i));
  const capped = await read(allMine, key(10));
  assert.equal(capped.events.length, 120);
  assert.equal(capped.cursor, key(130));
  // No cursor with events: the newest visible rows were returned, nothing newer is visible: last scanned row.
  assert.equal((await read(someMine, null)).cursor, key(610));
  assert.deepEqual(socialFeedScan([]), { last: null, full: false });
});

test('dashboard wiring: one reader, shared db for the system feed, no per-viewer feed SQL left', () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.match(source, /^const socialFeed = createSocialFeedReader\(\{ sql, decodeHexText \}\);$/m);
  assert.match(source, /const read = \(cursor\) => socialFeed\.commandRows\(viewer, cursor, actions\);/);
  assert.match(source, /return feedOrReenter\(read\(cursorText\), read, \(rows, cursor\) => \{\n\s*const chat = selectChatEvents\(rows\.chat, viewer, cursor\);\n\s*return rows\.emotion \? mergeEmotionEvents\(chat, rows\.emotion, viewer, cursor\) : chat;/);
  assert.match(source, /readSocialFeed\(url\.searchParams\.get\('cursor'\), \(chat\) => readPublicChatFeed\(account, chat\), socialFeed\.db, /);
  assert.doesNotMatch(source, /s\.resident=1 OR s\.char_id=/);
  assert.doesNotMatch(source, /withEmotionFeed|createEmotionFeed/);
  const voice = readFileSync(new URL('../ops/ro-stack/voice-message-service.mjs', import.meta.url), 'utf8');
  assert.match(voice, /createSocialVoiceRows\(\{ sql, decodeHexText, maxDurationMs: config\.maxDurationMs,/);
  assert.match(voice, /const select = \(\{ clips \}, cursor\) => selectVoiceEvents\(clips, viewer, cursor, \{ blocked, config, now: now\(\) \}\);/);
  assert.match(voice, /\.\.\.await feedOrReenter\(rows, \(cursor\) => voiceRows\(viewer, cursor\), select\),/);
  assert.doesNotMatch(voice, /ORDER BY c\.confirmed_at,c\.command_id LIMIT 600/);
});

// #266 M3 (rule 11): a cursor read that filled the LIMIT is a gap: the same request re-enters with the newest window.
test('gap: a full cursor read re-enters with the newest window (chat and voice), a short one stays a delta', async () => {
  const hidden = (n) => chatLine({ n, sender: 150200, receipt: publicReceipt(150200, [150999], 'h' + n) });
  const mine = (n) => chatLine({ n, sender: 150200, receipt: publicReceipt(150200, [150105], 'v' + n) });
  const cursorRows = Array.from({ length: 600 }, (_, i) => hidden(11 + i)).join('\n');
  const newestRows = [...Array.from({ length: 599 }, (_, i) => hidden(2000 + i)), mine(2600)].join('\n');
  const statements = [];
  const reader = createSocialFeedReader({ sql: async (text) => { statements.push(text); return / DESC LIMIT 600;$/.test(text) ? newestRows : cursorRows; }, decodeHexText });
  const cursor = `1010.${id(10)}`;
  const chatFeed = (r) => {
    const read = (c) => r.commandRows(150105, c, actions);
    return feedOrReenter(read(cursor), read, (rows, c) => selectChatEvents(rows.chat, 150105, c));
  };
  const feed = await chatFeed(reader);
  assert.equal(feed.reset, true, 'the gap read continues without the cursor');
  assert.deepEqual(feed.events.map((e) => e.message), ['v2600']);
  assert.equal(statements.length, 2);
  assert.match(statements[1], / DESC LIMIT 600;$/);
  const shortStatements = [];
  const short = createSocialFeedReader({ sql: async (text) => { shortStatements.push(text); return cursorRows.split('\n').slice(0, 599).join('\n'); }, decodeHexText });
  const delta = await chatFeed(short);
  assert.equal(delta.reset, false, 'fewer than 600 rows after the cursor: no gap');
  assert.equal(shortStatements.length, 1);
  // Voice: the same rule on the shared voice read.
  const voiceLine = (n, recipients) => [id(n), '150200', String(1000 + n), hex(JSON.stringify({ schema: 'pa-voice-v1', channel: 'public', scope: 'area',
    authority: 'rathena.persistent_agent.voice_area', charId: 150200, accountId: 1, sender: 'P', map: 'prontera', voiceId: id(5000 + n), durationMs: 1000, recipients })),
  'social_voice', 'CONFIRMED', id(5000 + n), '150200', '9000000'].join('\t');
  const voiceStatements = [];
  const voice = createSocialVoiceRows({ sql: async (text) => { voiceStatements.push(text);
    return / DESC LIMIT 600;$/.test(text) ? voiceLine(3000, [150105]) : Array.from({ length: 600 }, (_, i) => voiceLine(11 + i, [150999])).join('\n'); },
  decodeHexText, since: () => 0, maxDurationMs: resolveVoiceLimits({}).maxDurationMs });
  const config = { verified: true, retentionMs: 86400000, ...resolveVoiceLimits({}) };
  const got = await feedOrReenter(voice(150105, cursor), (c) => voice(150105, c),
    ({ clips }, c) => selectVoiceEvents(clips, 150105, c, { config, now: 9000000 }));
  assert.equal(got.reset, true);
  assert.deepEqual(got.events.map((e) => e.voiceId), [id(8000)]);
  assert.equal(voiceStatements.length, 2);
});

// #266 M4 (rule 11): a cursor followed by a full page (>= 120) of clips the viewer may hear is a gap like a full LIMIT:
// one voice feed answers the newest window with reset:true (the shared no-cursor read), fewer stay a delta.
test('gap: a cursor followed by a page (>= 120) of visible clips re-enters with the newest window in one feed', async () => {
  const config = { verified: true, retentionMs: 86400000, ...resolveVoiceLimits({}) };
  const now = 10_000_000;
  const voiceLine = (n) => [id(n), '150200', String(1000 + n), hex(JSON.stringify({ schema: 'pa-voice-v1', channel: 'public', scope: 'area',
    authority: 'rathena.persistent_agent.voice_area', charId: 150200, accountId: 1, sender: 'P', map: 'prontera', voiceId: id(5000 + n),
    durationMs: 1000, recipients: [150105] })), 'social_voice', 'CONFIRMED', id(5000 + n), '150200', String(now - 1000)].join('\t');
  const cursor = `1010.${id(10)}`;
  for (const visible of [119, 120, 121, 599]) {
    const lines = Array.from({ length: visible }, (_, i) => voiceLine(11 + i)).join('\n'), feedSql = [];
    const service = createVoiceMessageService({ sql: async (text) => {
      if (!/FORCE INDEX \(created_idx\).*command_status='CONFIRMED'/.test(text)) return '';
      feedSql.push(text);
      return lines;
    }, decodeHexText, voiceRoot: '.', readPublicChatCapability: async () => ({ outbound: true, reason: null }), json: () => {}, fs: {},
    runtimeMode: 'isolated-test', now: () => now, config });
    const feed = await service.feed({ accountId: 2000, characterId: 150105 }, cursor);
    const voiceIds = feed.events.map((e) => e.voiceId);
    if (visible < 120) {
      assert.equal(feed.reset, false, `${visible}: delta`);
      assert.deepEqual(voiceIds, Array.from({ length: visible }, (_, i) => id(5011 + i)));
      assert.equal(feedSql.length, 1);
      continue;
    }
    assert.equal(feed.reset, true, `${visible} visible clips after the cursor: re-entry`);
    assert.deepEqual(voiceIds, Array.from({ length: 120 }, (_, i) => id(5011 + visible - 120 + i)), `${visible}: the newest 120 in one feed`);
    assert.equal(feedSql.length, 2);
    assert.match(feedSql[1], / DESC LIMIT 600;$/, 'the re-entry is the shared no-cursor read');
  }
});

// #266 M2: voice block lists in memory. One PK read for the misses of the same moment, LRU bound, and the writes of this
// service (the only writer) drop the entry; a load that was running across a write is not cached.
test('voice block cache: batched misses, LRU bound, invalidation beats an in-flight load', async () => {
  const { createVoiceBlockCache } = voiceServiceModule;
  assert.equal(typeof createVoiceBlockCache, 'function', 'createVoiceBlockCache exported');
  const table = new Map([[1, [150201, 150202]], [2, [150203]]]);
  const started = [];
  const sql = (text) => {
    const ids = [...text.matchAll(/\b(\d+)\b/g)].map((m) => Number(m[1]));
    const snapshot = [...table].filter(([account]) => ids.includes(account)).flatMap(([account, list]) => list.map((c) => `${account}\t${c}`)).join('\n');
    return new Promise((resolve, reject) => started.push({ text, resolve: () => resolve(snapshot), reject }));
  };
  const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
  const cache = createVoiceBlockCache({ sql, max: 3 });
  const first = [1, 2, 7].map((account) => cache.get(account));
  await flush();
  assert.equal(started.length, 1, 'the misses of the same moment share one read');
  assert.match(started[0].text, /FROM web_social_blocks/);
  assert.match(started[0].text, /account_id IN \(1,2,7\)/);
  started[0].resolve();
  assert.deepEqual((await Promise.all(first)).map((set) => [...set]), [[150201, 150202], [150203], []]);
  assert.deepEqual([...(await cache.get(1))], [150201, 150202]);
  assert.equal(started.length, 1, 'a hit reads nothing');
  // A write during a load: the loaded (older) list is not cached, the next read loads again.
  cache.invalidate(1);
  const during = cache.get(1);
  await flush();
  assert.equal(started.length, 2);
  table.set(1, [150201, 150202, 150209]);
  cache.invalidate(1);
  started[1].resolve();
  await during;
  const fresh = cache.get(1);
  await flush();
  assert.equal(started.length, 3, 'the list loaded across the write is not used for later reads');
  started[2].resolve();
  assert.deepEqual([...(await fresh)], [150201, 150202, 150209]);
  // LRU: at most 3 accounts; 1 was used last, 2 and 7 go first.
  const more = [8, 9].map((account) => cache.get(account));
  await flush();
  started[3].resolve();
  await Promise.all(more);
  const misses = started.length;
  await cache.get(1);
  assert.equal(started.length, misses, 'recently used account kept');
  const evicted = cache.get(2);
  await flush();
  assert.equal(started.length, misses + 1, 'least recently used account dropped');
  started.at(-1).resolve();
  await evicted;
  // A failed read reaches its readers and caches nothing.
  const failing = cache.get(42);
  await flush();
  started.at(-1).reject(new Error('DB_DOWN'));
  await assert.rejects(failing, /DB_DOWN/);
  const retry = cache.get(42);
  await flush();
  started.at(-1).resolve();
  assert.deepEqual([...(await retry)], []);
});

test('voice feed: no per-viewer SQL (blocks cached, own rejections from one shared read)', async () => {
  const config = { verified: true, retentionMs: 86400000, ...resolveVoiceLimits({}) };
  const statements = [];
  const rejected = [[id(301), 150105], [id(302), 150106], [id(303), 150105]].map(([voiceId, charId]) => [voiceId, 'REJECTED', 'VOICE_SENDER_MUTED', charId].join('\t')).join('\n');
  const service = createVoiceMessageService({ sql: async (text) => { statements.push(text); return /command_status='REJECTED'/.test(text) ? rejected : ''; },
    decodeHexText, voiceRoot: '.', readPublicChatCapability: async () => ({ outbound: true, reason: null }), json: () => {}, fs: {},
    runtimeMode: 'isolated-test', now: () => 10_000_000, config });
  const feeds = await Promise.all([150105, 150106, 150107].map((charId, i) => service.feed({ accountId: 2000 + i, characterId: charId }, null)));
  assert.deepEqual(feeds.map((f) => f.rejected.map((r) => r.voiceId)), [[id(301), id(303)], [id(302)], []]);
  assert.equal(statements.filter((t) => /command_status='REJECTED'/.test(t)).length, 1);
  assert.equal(statements.filter((t) => /web_social_blocks/.test(t)).length, 1);
  assert.doesNotMatch(statements.join('\n'), /v\.char_id=\d/, 'no per-viewer predicate left');
  const again = statements.length;
  await service.feed({ accountId: 2000, characterId: 150105 }, null);
  assert.equal(statements.slice(again).filter((t) => /web_social_blocks/.test(t)).length, 0, 'a known account reads no block list');
});

// The block cache is exact only while voice-message-service.mjs is the only writer of web_social_blocks.
test('web_social_blocks is written only by the voice message service', () => {
  const root = fileURLToPath(new URL('../ops/', import.meta.url)), writers = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(mjs|js|cjs|sql|ps1|py|cmd|bat|sh)$/.test(entry.name) &&
        /(INSERT|DELETE|UPDATE|REPLACE)[^;]*web_social_blocks/i.test(readFileSync(path, 'utf8'))) writers.push(path.slice(root.length).replace(/\\/g, '/'));
    }
  };
  walk(root);
  assert.deepEqual(writers, ['ro-stack/voice-message-service.mjs']);
});
