#!/usr/bin/env node
// G8L-211 P-SOCIAL S0: the social feed GET reads the NEWEST window with viewer-independent SQL,
// shared by concurrent readers, and keeps exactly the same visibility as before.
// Real SQL on an isolated MariaDB (default 127.0.0.1:3308, schema test_g211_social_s0); production ports refused.
// It runs the real readPublicChatFeed extracted from dashboard.mjs and the real voice service feed().
//   node scripts/test-social-feed-newest.mjs                       scenarios (exit 1 on any FAIL)
//   node scripts/test-social-feed-newest.mjs --measure             + p50/p95 and SQL counts (700/50 rows, 500 readers; chat and voice)
//   node scripts/test-social-feed-newest.mjs --mutate --mut-dir D  mutated social-feed-rows copies (chat + voice service) must FAIL
//   node scripts/test-social-feed-newest.mjs --teardown            drop the throwaway user and schema
// Setup/teardown use the mariadb client as root (isolated instance, no password); the test connects as a
// schema-scoped throwaway user through the Dashboard's own pool (createDashboardDatabase).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { tmpdir } from 'node:os';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const stack = join(root, 'ops/ro-stack');
const argv = process.argv.slice(2);
const arg = (name, fallback) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const flag = (name) => argv.includes('--' + name);
const port = Number(arg('port', '3308'));
const schema = arg('schema', 'test_g211_social_s0');
if ([3306, 3307, 6901, 6122, 5122, 8788].includes(port) || !/^test_[a-z0-9_]+$/.test(schema)) {
  console.error('REFUSED: isolated port and test_* schema only');
  process.exit(2);
}
const feedModulePath = arg('feed-module', join(stack, 'dashboard/social-feed-rows.mjs'));
const voiceModulePath = arg('voice-module', join(stack, 'voice-message-service.mjs'));
const testUser = 'ss0_' + schema.replace(/^test_(g211_)?/, '').slice(0, 20);
const testPassword = 'ss0-' + schema;

function adminSql(text) {
  const bin = arg('mariadb-bin', 'C:\\Program Files\\MariaDB 12.3\\bin');
  const r = spawnSync(join(bin, process.platform === 'win32' ? 'mariadb.exe' : 'mariadb'),
    ['--protocol=TCP', '--host=127.0.0.1', `--port=${port}`, '--user=root', '--skip-ssl'],
    { input: text, encoding: 'utf8', windowsHide: true, env: { ...process.env, MYSQL_PWD: '' } });
  if (r.status !== 0) throw new Error('ADMIN_SQL_FAILED: ' + (r.stderr ?? '').trim().split(/\r?\n/)[0]);
}
if (flag('teardown')) {
  adminSql(`DROP DATABASE IF EXISTS \`${schema}\`; DROP USER IF EXISTS '${testUser}'@'%'; DROP USER IF EXISTS '${testUser}'@'localhost';`);
  console.log('TEARDOWN done');
  process.exit(0);
}

const toUrl = (path) => pathToFileURL(path).href;

// --mutate: copies of social-feed-rows.mjs with one key line broken must make named scenarios FAIL.
// The voice service imports social-feed-rows.mjs itself, so each mutation also gets a voice service copy
// that imports the mutated module (chat and voice paths both run the mutation).
if (flag('mutate')) {
  const original = readFileSync(join(stack, 'dashboard/social-feed-rows.mjs'), 'utf8');
  const voiceOriginal = readFileSync(join(stack, 'voice-message-service.mjs'), 'utf8');
  const dir = arg('mut-dir', tmpdir());
  mkdirSync(dir, { recursive: true });
  const base = toUrl(join(stack, 'dashboard')) + '/', stackBase = toUrl(stack) + '/';
  const MUTATIONS = [
    { id: 'newest-asc', from: 'ORDER BY c.confirmed_at DESC,c.command_id DESC', to: 'ORDER BY c.confirmed_at,c.command_id', expect: ['S0-1 ', 'S0-6 '] },
    { id: 'no-resident', from: "row.resident === 1 || (row.resident === 0 && row.charId === viewer)", to: 'true', expect: ['S0-3 '] },
    { id: 'no-single-flight', from: 'const waiting = pending.get(key);', to: 'const waiting = null;', expect: ['S0-2 ', 'S0-7 '] },
    // #266 M3: the cursor stays at the last returned event (a needless re-entry follows) / no gap re-entry (old pages).
    { id: 'no-scan-advance', from: 'if (!scan?.last || (decodePublicChatCursor(cursorText) && feed.events.length >= limit)) return feed;', to: 'return feed;',
      expect: ['S0-14 ', 'S0-15 '] },
    { id: 'no-gap-reentry', from: 'const feed = rows.scan.full ? null : select(rows, rows.cursor);',
      to: 'const feed = select(rows, rows.cursor);', expect: ['S0-8b ', 'S0-9b ', 'S0-11 ', 'S0-12 '] },
    // #266 M4: a page (>= 120) of visible events after the cursor is paged through instead of re-entering / the threshold moves.
    { id: 'no-page-reentry', from: 'if (feed && feed.events.length < limit) return', to: 'if (feed) return', expect: ['S0-16 ', 'S0-17 '] },
    { id: 'page-threshold-gt', from: 'if (feed && feed.events.length < limit) return', to: 'if (feed && feed.events.length <= limit) return',
      expect: ['S0-16 ', 'S0-17 '] },
    // Voice service only (#266 M2). r1's 'voice-shared-late' is gone with the per-viewer SQL it guarded the order against.
    { id: 'block-cache-off', voice: [['const known = cache.get(id);', 'const known = null;']], expect: ['S0-7e '] },
    { id: 'block-no-invalidate', voice: [['finally { blocks.invalidate(accountId); }', 'finally { void accountId; }']], expect: ['S0-13 '] },
    { id: 'rejected-per-viewer', voice: [["rejectedRead('rejected', ", "rejectedRead('rejected' + viewer, "]], expect: ['S0-7d ', 'S0-7e '] },
    { id: 'sweep-every-request', voice: [['      await sweepDue();', '      await sweep();']], expect: ['S0-7f '] },
  ];
  let bad = 0;
  for (const m of MUTATIONS) {
    const voiceLf = voiceOriginal.replace(/\r\n/g, '\n');
    if ((m.from && !original.includes(m.from)) || (m.voice ?? []).some(([from]) => !voiceLf.includes(from))) {
      console.log(`FAIL mutation ${m.id}: anchor missing`); bad += 1; continue;
    }
    const path = join(dir, `social-feed-rows.${m.id}.mjs`), voicePath = join(dir, `voice-message-service.${m.id}.mjs`);
    writeFileSync(path, (m.from ? original.replace(m.from, m.to) : original).replace(/from '\.\//g, `from '${base}`));
    writeFileSync(voicePath, (m.voice ?? []).reduce((text, [from, to]) => text.replace(from, to), voiceLf)
      .replace("from './dashboard/social-feed-rows.mjs'", `from '${toUrl(path)}'`).replace(/from '\.\//g, `from '${stackBase}`));
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--port', String(port), '--schema', schema,
      '--feed-module', path, '--voice-module', voicePath], { encoding: 'utf8', windowsHide: true });
    const failed = child.stdout.split(/\r?\n/).filter((line) => line.startsWith('FAIL '));
    const ok = child.status === 1 && m.expect.every((label) => failed.some((line) => line.startsWith('FAIL ' + label)));
    console.log(`${ok ? 'PASS' : 'FAIL'} mutation ${m.id} -> ${failed.map((line) => line.split(' :: ')[0].slice(5)).join(' | ') || 'no FAIL'}`);
    if (!ok) bad += 1;
  }
  console.log(`\nMUTATION RESULT ${bad === 0 ? 'PASS' : 'FAIL'}`);
  process.exit(bad === 0 ? 0 : 1);
}

const { createDashboardDatabase } = await import(toUrl(join(stack, 'dashboard-db.mjs')));
const chat = await import(toUrl(join(stack, 'dashboard/public-chat-contract.mjs')));
const emotion = await import(toUrl(join(stack, 'dashboard/emotion-contract.mjs')));
const { createVoiceMessageService, VOICE_SCHEMA_SQL } = await import(toUrl(voiceModulePath));
const { resolveVoiceLimits } = await import(toUrl(join(stack, 'config/voice-limits.mjs')));
// Before S0 this module does not exist; the old dashboard code does not use it.
const feedModule = existsSync(feedModulePath) ? await import(toUrl(feedModulePath)) : null;

// ---- dashboard.mjs code under test (extracted, CRLF-normalized) ----
const source = readFileSync(join(stack, 'dashboard.mjs'), 'utf8').replace(/\r\n/g, '\n');
function balanced(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}' && --depth === 0) return i + 1;
  }
  throw new Error('UNBALANCED');
}
function fn(name, isAsync) {
  const start = source.indexOf((isAsync ? 'async function ' : 'function ') + name + '(');
  if (start < 0) throw new Error('missing ' + name);
  return source.slice(start, balanced(source, source.indexOf('{', source.indexOf(')', start))));
}
const readerLine = /^const socialFeed = [^\n]*;$/m.exec(source)?.[0] ?? '';
// The shipped whisper flag is open (G8L-257); the rest keep their contract defaults.
const enabledChatActions = () => chat.enabledChatActions();
function dashboardFeed(sqlFn) {
  const deps = {
    sql: sqlFn, PUBLIC_CHAT_WINDOW_MINUTES: chat.PUBLIC_CHAT_WINDOW_MINUTES, enabledChatActions,
    selectPublicChatFeed: chat.selectPublicChatFeed, mergeEmotionFeed: emotion.mergeEmotionFeed,
    selectChatEvents: chat.selectChatEvents, mergeEmotionEvents: emotion.mergeEmotionEvents,
    createSocialFeedReader: feedModule?.createSocialFeedReader, advanceFeedCursor: feedModule?.advanceFeedCursor, feedOrReenter: feedModule?.feedOrReenter,
  };
  const code = [fn('decodeHexText', false), readerLine, fn('readPublicChatFeed', true),
    'return { readPublicChatFeed, decodeHexText };'].join('\n');
  return new Function(...Object.keys(deps), code)(...Object.values(deps));
}

// ---- isolated schema ----
const reference = readFileSync(join(stack, 'sql/reference/production-project-schema-20260929.sql'), 'utf8');
function referenceTable(name) {
  const m = new RegExp('CREATE TABLE IF NOT EXISTS `' + name + '` \\([\\s\\S]*?\\) ENGINE=[^;]*;').exec(reference);
  if (!m) throw new Error('reference table missing: ' + name);
  return m[0];
}
adminSql(`DROP DATABASE IF EXISTS \`${schema}\`; CREATE DATABASE \`${schema}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '${testUser}'@'%' IDENTIFIED BY '${testPassword}';
CREATE USER IF NOT EXISTS '${testUser}'@'localhost' IDENTIFIED BY '${testPassword}';
GRANT ALL PRIVILEGES ON \`${schema}\`.* TO '${testUser}'@'%'; GRANT ALL PRIVILEGES ON \`${schema}\`.* TO '${testUser}'@'localhost';
USE \`${schema}\`;
${referenceTable('persistent_agent_command')}
ALTER TABLE persistent_agent_command ADD KEY IF NOT EXISTS ix_agent_command_queued (command_status, requested_at, command_id);
${referenceTable('persistent_agent_live_status')}
CREATE TABLE \`char\` (char_id INT UNSIGNED NOT NULL PRIMARY KEY, name VARCHAR(30) NOT NULL);
${VOICE_SCHEMA_SQL.join('\n')}`);
const db = createDashboardDatabase({ host: '127.0.0.1', port, user: testUser, password: testPassword, database: schema });
const exec = (text) => db.queryText(text);

let failures = 0;
const results = [];
const coverageReport = {};
const check = (ok, label, detail = '') => {
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (detail ? ' :: ' + detail : ''));
  results.push({ label, ok });
  if (!ok) failures += 1;
};
// settled(): every statement this log started has finished (a failed feed leaves its other reads in the pool).
const counting = () => {
  const log = [], inflight = [];
  return { log, settled: () => Promise.all(inflight), sql: (text) => { log.push(text); const run = exec(text); inflight.push(run.catch(() => {})); return run; } };
};
const pct = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.max(0, Math.ceil(xs.length * p) - 1))];
const r2 = (x) => Math.round(x * 100) / 100;

// ---- fixtures ----
const uuid = (n, tag = 0) => {
  const h = (n >>> 0).toString(16).padStart(8, '0');
  return `${h}-${String(tag).padStart(4, '0')}-4000-8000-${h}${'0'.repeat(4)}`;
};
const q = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const VIEWERS = Array.from({ length: 20 }, (_, i) => 150101 + i);
const SENDERS = Array.from({ length: 10 }, (_, i) => 150201 + i);
const OFFLINE_SENDER = 150301, NO_STATUS_SENDER = 150401;
const publicReceipt = (sender, recipients, message) => JSON.stringify({ schema: 'pa-public-chat-v1', channel: 'public', scope: 'area',
  authority: 'rathena.clif_GlobalMessage', charId: sender, accountId: 2000000 + sender, sender: 'P' + sender, map: 'prontera', message, recipients });
const whisperReceipt = (sender, target, message) => JSON.stringify({ schema: 'pa-whisper-chat-v1', channel: 'whisper', scope: 'whisper',
  authority: 'rathena.clif_wis_message', charId: sender, accountId: 2000000 + sender, sender: 'P' + sender, map: 'prontera', message,
  target: 'P' + target, targetCharId: target, recipients: [target] });
const VOICE_MS = Math.max(resolveVoiceLimits({}).minDurationMs, 1000);
const voiceReceipt = (sender, voiceId, recipients) => JSON.stringify({ schema: 'pa-voice-v1', channel: 'public', scope: 'area',
  authority: 'rathena.persistent_agent.voice_area', charId: sender, accountId: 2000000 + sender, sender: 'P' + sender, map: 'prontera',
  voiceId, durationMs: VOICE_MS, recipients });

async function reset({ filler = 0 } = {}) {
  await exec('DELETE FROM persistent_agent_command; DELETE FROM persistent_agent_live_status; DELETE FROM web_social_voice; DELETE FROM web_social_blocks; DELETE FROM `char`;');
  const status = [...VIEWERS, ...SENDERS].map((id) => `(${id},${2000000 + id},1)`);
  status.push(`(${OFFLINE_SENDER},${2000000 + OFFLINE_SENDER},0)`);
  for (let i = 0; i < filler; i += 1) status.push(`(${160000 + i},${3000000 + i},${i % 4 === 0 ? 1 : 0})`);
  for (let i = 0; i < status.length; i += 500)
    await exec(`INSERT INTO persistent_agent_live_status (char_id,account_id,resident) VALUES ${status.slice(i, i + 500).join(',')};`);
}
// rows: {id, sender, action, receipt|null, status, reason, ageSec (requested_at = now - ageSec), confirmLagMs}
// One base time per call, so the 200-row batches of one call do not drift apart (S0-10 spacing).
async function insertCommands(rows) {
  const base = (await exec('SELECT CURRENT_TIMESTAMP(3);')).trim();
  const ago = (ms) => `TIMESTAMP'${base}'-INTERVAL ${Math.round(ms) * 1000} MICROSECOND`;
  for (let i = 0; i < rows.length; i += 200) {
    const values = rows.slice(i, i + 200).map((r) => {
      const status = r.status ?? 'CONFIRMED', ms = r.ageSec * 1000;
      const confirmed = status === 'QUEUED' ? 'NULL' : ago(ms - (r.confirmLagMs ?? 100));
      return `(${q(r.id)},${r.sender},${q(r.action)},'{}','${'0'.repeat(64)}',1,${q(status)},${ago(ms)},${confirmed},${r.receipt === null ? 'NULL' : q(r.receipt)},${r.reason ? q(r.reason) : 'NULL'})`;
    });
    await exec(`INSERT INTO persistent_agent_command (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at,confirmed_at,result_json,reason_code) VALUES ${values.join(',')};`);
  }
}

// The pre-S0 GET (main 50074db13 dashboard.mjs:7562), kept here verbatim as the visibility reference.
const legacyChatSql = (viewer, actions) => `SELECT c.command_id,c.char_id,ROUND(UNIX_TIMESTAMP(c.confirmed_at)*1000),HEX(c.result_json),c.action FROM persistent_agent_live_status s STRAIGHT_JOIN persistent_agent_command c FORCE INDEX (ix_agent_command_pending) ON c.char_id=s.char_id AND c.command_status='CONFIRMED' AND c.requested_at>=CURRENT_TIMESTAMP(3)-INTERVAL 30 MINUTE WHERE (s.resident=1 OR s.char_id=${viewer}) AND c.action IN (${actions.map((a) => `'${a}'`).join(',')}) AND c.result_json IS NOT NULL ORDER BY c.confirmed_at,c.command_id LIMIT 600;`;
async function legacyChatFeed(viewer, cursorText, decodeHexText) {
  const out = await exec(legacyChatSql(viewer, enabledChatActions()));
  const rows = (out ? out.split(/\r?\n/) : []).filter(Boolean).map((line) => {
    const [commandId, charId, at, hex, action] = line.split('\t');
    let text = '';
    try { text = decodeHexText(hex); } catch { text = ''; }
    return [commandId, charId, at, text, action];
  });
  return chat.selectPublicChatFeed(rows, viewer, cursorText);
}

// Same events and reset as the pre-S0 read; the opaque cursor may only be further on (#266: a read that returned every row
// the viewer may see moves the cursor past the rows hidden from it). S0-14/S0-15 pin that no row is skipped.
const cursorKey = (text) => { const m = /^(\d+)\.([0-9a-f-]{36})$/.exec(String(text ?? '')); return m ? [Number(m[1]), m[2]] : [-1, '']; };
const notBehind = (a, b) => { const [x, y] = [cursorKey(a), cursorKey(b)]; return x[0] > y[0] || (x[0] === y[0] && x[1] >= y[1]); };
const sameFeed = (before, after) => JSON.stringify(before.events) === JSON.stringify(after.events) && before.reset === after.reset &&
  notBehind(after.cursor, before.cursor);

await main().catch((error) => { console.error(error); failures += 1; });
await db.close();
console.log(`\nRESULT ${failures === 0 ? 'PASS' : 'FAIL'} (${results.filter((r) => r.ok).length}/${results.length})`);
process.exit(failures === 0 ? 0 : 1);

async function main() {
  // ① 700 confirmed chats in the 30 minute window, all addressed to viewer V: the newest must be in the feed.
  const V = VIEWERS[0];
  await reset();
  const many = Array.from({ length: 700 }, (_, i) => ({
    id: uuid(i + 1, 1), sender: SENDERS[i % SENDERS.length], action: 'social_public',
    receipt: publicReceipt(SENDERS[i % SENDERS.length], [V], 'm' + (i + 1)), ageSec: 700 - i,
  }));
  await insertCommands(many);
  {
    const c = counting(), { readPublicChatFeed } = dashboardFeed(c.sql);
    const feed = await readPublicChatFeed({ characterId: V }, null);
    const ids = feed.events.map((e) => e.commandId);
    check(ids.includes(uuid(700, 1)), 'S0-1 newest of 700 rows is in the no-cursor feed', `events=${ids.length} last=${feed.events.at(-1)?.message}`);
    check(ids.length === 120 && feed.events[0].message === 'm581', 'S0-1b feed is the newest 120 (m581..m700)', `first=${feed.events[0]?.message}`);
    // ⑤ cursor past the 600th row (a page that already shows m650) still advances.
    const at650 = (await exec(`SELECT ROUND(UNIX_TIMESTAMP(confirmed_at)*1000) FROM persistent_agent_command WHERE command_id='${uuid(650, 1)}';`)).trim();
    const cursor = `${at650}.${uuid(650, 1)}`;
    const next = await readPublicChatFeed({ characterId: V }, cursor);
    check(next.events.length === 50 && next.events[0].message === 'm651' && next.events.at(-1).message === 'm700',
      'S0-5 cursor after row 600 returns rows 651..700', `got=${next.events.length} first=${next.events[0]?.message}`);
  }
  // ② 20 concurrent no-cursor GETs from 20 viewers share one SQL statement.
  {
    const c = counting(), { readPublicChatFeed } = dashboardFeed(c.sql);
    const feeds = await Promise.all(VIEWERS.map((viewer) => readPublicChatFeed({ characterId: viewer }, null)));
    check(c.log.length === 1, 'S0-2 20 concurrent feed reads -> 1 SQL', `sql=${c.log.length}`);
    check(feeds[0].events.length === 120 && feeds.slice(1).every((f) => f.events.length === 0),
      'S0-2b shared read still filters per viewer', `V=${feeds[0].events.length} others=${feeds.slice(1).map((f) => f.events.length).join(',')}`);
  }
  // ③ guard: an offline (resident=0) sender's line is hidden from others, visible to the sender itself.
  await reset();
  await insertCommands([
    { id: uuid(1, 3), sender: OFFLINE_SENDER, action: 'social_public', receipt: publicReceipt(OFFLINE_SENDER, [V], 'offline'), ageSec: 10 },
    { id: uuid(2, 3), sender: SENDERS[0], action: 'social_public', receipt: publicReceipt(SENDERS[0], [V], 'online'), ageSec: 9 },
  ]);
  {
    const { readPublicChatFeed } = dashboardFeed(counting().sql);
    const other = (await readPublicChatFeed({ characterId: V }, null)).events.map((e) => e.message);
    const self = (await readPublicChatFeed({ characterId: OFFLINE_SENDER }, null)).events.map((e) => e.message);
    check(other.join() === 'online', 'S0-3 resident=0 sender hidden from recipient', `got=${other.join()}`);
    check(self.join() === 'offline', 'S0-3b resident=0 sender still sees own line', `got=${self.join()}`);
  }
  // ④ visibility equivalence with the pre-S0 GET on a mixed set (< 600 rows), every viewer, with and without cursor.
  await reset();
  const mixed = [];
  let n = 0;
  const add = (r) => mixed.push({ id: uuid(++n, 4), ageSec: 900 - n, ...r });
  const everyone = [...VIEWERS, ...SENDERS, OFFLINE_SENDER, NO_STATUS_SENDER];
  for (let i = 0; i < 300; i += 1) {
    const sender = everyone[(i * 7) % everyone.length];
    const recipients = everyone.filter((id, k) => id !== sender && (k + i) % 3 === 0);
    const kind = i % 10;
    if (kind === 0) add({ sender, action: 'social_whisper', receipt: whisperReceipt(sender, VIEWERS[i % VIEWERS.length], 'w' + i) });
    else if (kind === 1) add({ sender, action: 'social_public', receipt: null }); // result NULL
    else if (kind === 2) add({ sender, action: 'social_public', receipt: publicReceipt(sender, recipients, 'q' + i), status: 'QUEUED' });
    else if (kind === 3) add({ sender, action: 'social_public', receipt: publicReceipt(sender, recipients, 'r' + i), status: 'REJECTED' });
    else if (kind === 4) add({ sender, action: 'social_party', receipt: publicReceipt(sender, recipients, 'p' + i) }); // channel closed
    else if (kind === 5) add({ sender, action: 'social_public', receipt: '{"schema":"broken"' });
    else add({ sender, action: 'social_public', receipt: publicReceipt(sender, recipients, 'a' + i) });
  }
  // Outside the 30 minute window (requested 40 minutes ago).
  for (let i = 0; i < 20; i += 1)
    mixed.push({ id: uuid(5000 + i, 4), sender: SENDERS[i % SENDERS.length], action: 'social_public', ageSec: 2400 + i,
      receipt: publicReceipt(SENDERS[i % SENDERS.length], VIEWERS, 'old' + i) });
  await insertCommands(mixed);
  {
    const { readPublicChatFeed, decodeHexText } = dashboardFeed(counting().sql);
    let same = 0, differ = [];
    for (const viewer of everyone) {
      const before = await legacyChatFeed(viewer, null, decodeHexText);
      const after = await readPublicChatFeed({ characterId: viewer }, null);
      const mid = before.events[Math.floor(before.events.length / 2)];
      const cursor = mid ? `${mid.at}.${mid.commandId}` : null;
      const beforeDelta = cursor ? await legacyChatFeed(viewer, cursor, decodeHexText) : before;
      const afterDelta = cursor ? await readPublicChatFeed({ characterId: viewer }, cursor) : after;
      if (sameFeed(before, after) && sameFeed(beforeDelta, afterDelta)) same += 1;
      else differ.push(viewer);
    }
    check(differ.length === 0, 'S0-4 same visible feed as the pre-S0 GET for every viewer (no cursor + cursor)', `same=${same} differ=${differ.join(',')}`);
  }
  // ④b push-path SQL (by primary key, LEFT JOIN) makes the same decision as the GET for every (row, viewer).
  if (feedModule?.socialRowColumnsSql && feedModule?.socialRowJoinSql && feedModule?.socialEventFor) {
    const ids = mixed.map((r) => q(r.id)).join(',');
    const out = await exec(`SELECT ${feedModule.socialRowColumnsSql('chat')} FROM persistent_agent_command c ${feedModule.socialRowJoinSql('chat')} WHERE c.command_id IN (${ids});`);
    const rows = feedModule.parseSocialRows('chat', out, dashboardFeed(counting().sql).decodeHexText);
    const { readPublicChatFeed } = dashboardFeed(counting().sql);
    const mismatches = [];
    for (const viewer of everyone) {
      const get = new Set((await readPublicChatFeed({ characterId: viewer }, null)).events.map((e) => JSON.stringify(e)));
      const push = new Set(rows.map((row) => feedModule.socialEventFor('chat', row, viewer, { actions: enabledChatActions() }))
        .filter(Boolean).map((e) => JSON.stringify(e)));
      if (get.size !== push.size || [...get].some((e) => !push.has(e))) mismatches.push(`${viewer}:${get.size}/${push.size}`);
    }
    check(mismatches.length === 0, 'S0-4b push-path row (PK + LEFT JOIN) == GET decision for every viewer', mismatches.join(' '));
  } else check(false, 'S0-4b push-path row (PK + LEFT JOIN) == GET decision for every viewer', 'social-feed-rows.mjs missing');

  // ⑥ voice: 700 clips, all to V: the newest is in the feed; ⑦ 20 concurrent voice feeds share the feed SQL.
  await reset();
  const nowMs = Date.now();
  const voices = Array.from({ length: 700 }, (_, i) => ({ id: uuid(i + 1, 6), voice: uuid(i + 1, 7), sender: SENDERS[i % SENDERS.length], ageSec: 700 - i }));
  await insertCommands(voices.map((v) => ({ id: v.id, sender: v.sender, action: 'social_voice', receipt: voiceReceipt(v.sender, v.voice, [V]), ageSec: v.ageSec })));
  for (let i = 0; i < voices.length; i += 200)
    await exec(`INSERT INTO web_social_voice (voice_id,command_id,account_id,char_id,mime_type,file_ext,byte_size,duration_ms,created_at) VALUES ${
      voices.slice(i, i + 200).map((v) => `(${q(v.voice)},${q(v.id)},${2000000 + v.sender},${v.sender},'audio/webm','webm',1000,${VOICE_MS},${nowMs - v.ageSec * 1000})`).join(',')};`);
  const voiceService = (sqlFn) => createVoiceMessageService({
    sql: sqlFn, decodeHexText: dashboardFeed(sqlFn).decodeHexText, voiceRoot: tmpdir(), readPublicChatCapability: async () => ({ outbound: true, reason: null }),
    enforceSocialRateLimit: () => {}, json: () => {}, fs: {}, runtimeMode: 'isolated-test', config: { verified: true, retentionMs: 86400000, ...resolveVoiceLimits({}) },
  });
  {
    const feed = await voiceService(counting().sql).feed({ accountId: 2000000 + V, characterId: V }, null);
    check(feed.events.some((e) => e.voiceId === voices.at(-1).voice), 'S0-6 newest of 700 voice clips is in the feed', `events=${feed.events.length}`);
    const c = counting(), service = voiceService(c.sql);
    await Promise.all(VIEWERS.map((viewer) => service.feed({ accountId: 2000000 + viewer, characterId: viewer }, null)));
    const feedSql = c.log.filter((text) => /FROM web_social_voice v FORCE INDEX \(created_idx\).*command_status='CONFIRMED'/.test(text)).length;
    check(feedSql === 1, 'S0-7 20 concurrent voice feeds -> 1 feed SQL', `feedSql=${feedSql} total=${c.log.length}`);
    // One failure of the shared read fails every feed sharing it, so it is requested before any per-viewer SQL.
    check(/FROM web_social_voice v FORCE INDEX \(created_idx\).*command_status='CONFIRMED'/.test(c.log[0] ?? ''), 'S0-7b shared voice feed SQL is issued before per-viewer SQL',
      `first=${String(c.log[0]).slice(0, 60)}`);
    // 100 simultaneous voice feeds through the Dashboard pool (8 connections + queue 64): no per-viewer SQL is left (#266 M2),
    // so every feed succeeds (S0 r1: 2 per-viewer reads each, >= 30 succeeded; pre-S0: the shared read was rejected, 0).
    const inflight = [];
    const shared100 = voiceService((text) => { const run = exec(text); inflight.push(run.catch(() => {})); return run; });
    const burstShared = await Promise.allSettled(Array.from({ length: 100 }, (_, i) =>
      shared100.feed({ accountId: 2000000 + VIEWERS[i % 20], characterId: VIEWERS[i % 20] }, null)));
    await Promise.all(inflight); // a failed feed leaves its other reads in the pool
    const ok100 = burstShared.filter((o) => o.status === 'fulfilled').length;
    check(ok100 === 100, 'S0-7c 100 simultaneous voice feeds (pool 8+64): 0 errors',
      `ok=${ok100} firstError=${String(burstShared.find((o) => o.status === 'rejected')?.reason?.message ?? '').slice(0, 40)}`);
    // #266 M2: N simultaneous feeds of N different accounts (cold block cache) cost the same few SQL for N=20 and N=200;
    // a second burst of the same accounts reads no block list at all (feed + rejections, both shared).
    const kinds = (log) => ({ total: log.length, feed: log.filter((t) => /command_status='CONFIRMED'/.test(t)).length,
      blocks: log.filter((t) => /FROM web_social_blocks/.test(t)).length, rejected: log.filter((t) => /command_status='REJECTED'/.test(t)).length });
    const burst = (svc, n) => Promise.allSettled(Array.from({ length: n }, (_, i) => svc.feed({ accountId: 3000000 + i, characterId: VIEWERS[i % 20] }, null)));
    const cold = {};
    for (const n of [20, 200]) {
      const log = counting();
      await burst(voiceService(log.sql), n);
      await log.settled();
      cold[n] = kinds(log.log);
    }
    check(cold[20].total <= 4 && cold[200].total <= 4, 'S0-7d N simultaneous voice feeds (cold): SQL total independent of N (<= 4 for N=20 and N=200)',
      JSON.stringify(cold));
    const warmLog = counting(), warm = voiceService(warmLog.sql);
    await burst(warm, 200);
    await warmLog.settled();
    const firstBurst = warmLog.log.length;
    await burst(warm, 200);
    await warmLog.settled();
    const second = kinds(warmLog.log.slice(firstBurst));
    check(second.blocks === 0 && second.total === 2, 'S0-7e second burst of the same 200 accounts: 0 block-list SQL, 2 shared SQL in all', JSON.stringify(second));
    // The real route (handle) runs the retention sweep first: one sweep per interval for everyone, not 2 SQL per request.
    const routeLog = counting(), route = voiceService(routeLog.sql);
    await Promise.allSettled(Array.from({ length: 200 }, (_, i) => route.handle(new URL('http://127.0.0.1/api/social/voice-feed'), { method: 'GET', headers: {} }, {},
      { accountId: 3000000 + i, characterId: VIEWERS[i % 20] })));
    await routeLog.settled();
    check(routeLog.log.length <= 6, 'S0-7f 200 simultaneous GET /api/social/voice-feed (handle + retention sweep): SQL total <= 6',
      `sql=${routeLog.log.length} sweep=${routeLog.log.filter((t) => /SELECT v\.voice_id,v\.file_ext/.test(t)).length}`);
    // #266 M2: the in-memory block list follows this service's own writes (the only writer of web_social_blocks):
    // a block hides the sender on the very next feed, an unblock shows it again.
    await exec(`INSERT INTO \`char\` (char_id,name) VALUES ${SENDERS.map((s) => `(${s},'P${s}')`).join(',')};`);
    const own = voiceService(counting().sql), viewerAccount = { accountId: 2000000 + V, characterId: V }, target = voices.at(-1);
    const hears = async () => (await own.feed(viewerAccount, null)).events.some((e) => e.sender === 'P' + target.sender);
    const heard = await hears();
    await own.block(viewerAccount, { voiceId: target.voice });
    const afterBlock = await hears();
    await own.unblock(viewerAccount, { name: 'P' + target.sender });
    const afterUnblock = await hears();
    check(heard && !afterBlock && afterUnblock, 'S0-13 block / unblock take effect on the next voice feed (cache follows the writes)',
      `before=${heard} afterBlock=${afterBlock} afterUnblock=${afterUnblock}`);
  }
  // ⑥b voice equivalence on < 600 clips with blocks: same events as the pre-S0 selection.
  await reset();
  const vmixed = Array.from({ length: 200 }, (_, i) => {
    const sender = SENDERS[i % SENDERS.length];
    return { id: uuid(i + 1, 8), voice: uuid(i + 1, 9), sender, ageSec: 1000 - i, recipients: VIEWERS.filter((_, k) => (k + i) % 4 === 0),
      status: i % 9 === 0 ? 'REJECTED' : 'CONFIRMED', receiptNull: i % 11 === 0, noVoiceRow: i % 13 === 0 };
  });
  await insertCommands(vmixed.map((v) => ({ id: v.id, sender: v.sender, action: 'social_voice', status: v.status, ageSec: v.ageSec,
    reason: v.status === 'REJECTED' ? 'VOICE_SENDER_MUTED' : null,
    receipt: v.receiptNull ? null : voiceReceipt(v.sender, v.voice, v.recipients) })));
  await exec(`INSERT INTO web_social_voice (voice_id,command_id,account_id,char_id,mime_type,file_ext,byte_size,duration_ms,created_at) VALUES ${
    vmixed.filter((v) => !v.noVoiceRow).map((v) => `(${q(v.voice)},${q(v.id)},${2000000 + v.sender},${v.sender},'audio/webm','webm',1000,${VOICE_MS},${nowMs - v.ageSec * 1000})`).join(',')};`);
  await exec(`INSERT INTO web_social_blocks (account_id,blocked_char_id,created_at) VALUES (${2000000 + VIEWERS[0]},${SENDERS[0]},1),(${2000000 + VIEWERS[4]},${SENDERS[3]},1);`);
  {
    const service = voiceService(counting().sql);
    const { decodeHexText } = dashboardFeed(counting().sql);
    const differ = [];
    let rejectedSeen = 0;
    for (const viewer of [...VIEWERS, ...SENDERS]) {
      const account = { accountId: 2000000 + viewer, characterId: viewer };
      const blocked = new Set((await exec(`SELECT blocked_char_id FROM web_social_blocks WHERE account_id=${account.accountId};`)).split(/\r?\n/).filter(Boolean).map(Number));
      const since = Date.now() - 30 * 60000;
      const legacy = await exec(`SELECT c.command_id,c.char_id,ROUND(UNIX_TIMESTAMP(c.confirmed_at)*1000),HEX(c.result_json),v.voice_id,v.char_id,v.created_at FROM web_social_voice v FORCE INDEX (created_idx) STRAIGHT_JOIN persistent_agent_command c ON c.command_id=v.command_id AND c.char_id=v.char_id WHERE v.created_at>=${since} AND c.action='social_voice' AND c.command_status='CONFIRMED' AND c.result_json IS NOT NULL ORDER BY c.confirmed_at,c.command_id LIMIT 600;`);
      const rows = legacy.split(/\r?\n/).filter(Boolean).map((line) => { const p = line.split('\t'); return [p[0], p[1], p[2], decodeHexText(p[3]), p[4], p[5], p[6]]; });
      const { selectVoiceFeed, selectOwnVoiceRejections } = await import(toUrl(join(stack, 'dashboard/voice-message-contract.mjs')));
      const before = selectVoiceFeed(rows, viewer, null, { blocked, config: { verified: true, retentionMs: 86400000, ...resolveVoiceLimits({}) }, now: Date.now() });
      const after = await service.feed(account, null);
      // Pre-S0 own rejections: the per-viewer SQL (LIMIT 20) + selectOwnVoiceRejections.
      const legacyOwn = await exec(`SELECT v.voice_id,c.command_status,c.reason_code FROM web_social_voice v JOIN persistent_agent_command c ON c.command_id=v.command_id AND c.char_id=v.char_id WHERE v.char_id=${viewer} AND v.created_at>=${since} AND c.command_status='REJECTED' LIMIT 20;`);
      const beforeOwn = selectOwnVoiceRejections(legacyOwn.split(/\r?\n/).filter(Boolean).map((line) => line.split('\t')));
      const sorted = (list) => JSON.stringify([...list].sort((a, b) => (a.voiceId < b.voiceId ? -1 : 1)));
      if (!sameFeed(before, after) || sorted(beforeOwn) !== sorted(after.rejected)) differ.push(viewer);
      rejectedSeen += beforeOwn.length;
    }
    check(differ.length === 0 && rejectedSeen > 0, 'S0-6b voice feed visibility and own rejections equal the pre-S0 reads (blocks, rejected, NULL, no row)',
      `differ=${differ.join(',')} rejected=${rejectedSeen}`);
  }

  // ⑧⑨ #266 review M1: a full LIMIT of rows hidden from V never holds V's cursor in place (chat ⑧, voice ⑨).
  //   a) V's first read finds none of V's rows in the newest 600: the next read, after one new row for V,
  //      returns exactly that row (not V's 25 minute old rows from the oldest end of the window).
  //   b) a page whose cursor is followed by 600 rows hidden from V gets V's next row in ONE read (#266 M3: re-entry).
  // ⑪⑫ #266 M3 (rule 11): a cursor 2000 rows behind + one new row for V -> ONE read returns exactly that row with
  //   reset:true (the newest window), never a page of old rows (chat ⑪, voice ⑫).
  // ⑭⑮ #266 M3: a read that returned every row V may see moves V's cursor past the rows hidden from V, so 500 + 200 hidden
  //   rows around V's two rows give a plain delta (reset:false), not a needless re-entry (chat ⑭, voice ⑮).
  // ⑯⑰ #266 M4 (rule 11): a cursor followed by >= 120 rows V may see (fewer than 600 rows in all) is a gap too: ONE read
  //   returns the newest 120 with reset:true, never the oldest page after the cursor; 119 rows stay a delta (chat ⑯, voice ⑰).
  const hiddenRows = (from, tag) => Array.from({ length: 600 }, (_, i) => ({ n: 200 + i, tag, sender: SENDERS[i % SENDERS.length],
    to: [VIEWERS[1]], text: 'hidden' + i, ageSec: from - i }));
  const chatFeed = dashboardFeed(counting().sql).readPublicChatFeed, chatRead = (cursor) => chatFeed({ characterId: V }, cursor);
  const insertChat = (list) => insertCommands(list.map((r) => ({ id: uuid(r.n, r.tag), sender: r.sender, action: 'social_public',
    receipt: publicReceipt(r.sender, r.to, r.text), ageSec: r.ageSec })));
  const voiceRead = (cursor) => voiceService(counting().sql).feed({ accountId: 2000000 + V, characterId: V }, cursor);
  async function insertVoice(list) {
    await insertCommands(list.map((r) => ({ id: uuid(r.n, r.tag), sender: r.sender, action: 'social_voice',
      receipt: voiceReceipt(r.sender, uuid(r.n, r.tag + 1), r.to), ageSec: r.ageSec })));
    const now = Date.now();
    for (let i = 0; i < list.length; i += 200)
      await exec(`INSERT INTO web_social_voice (voice_id,command_id,account_id,char_id,mime_type,file_ext,byte_size,duration_ms,created_at) VALUES ${
        list.slice(i, i + 200).map((r) => `(${q(uuid(r.n, r.tag + 1))},${q(uuid(r.n, r.tag))},${2000000 + r.sender},${r.sender},'audio/webm','webm',1000,${VOICE_MS},${now - r.ageSec * 1000})`).join(',')};`);
  }
  const label = (e) => e.message === '語音訊息' ? e.voiceId : e.message;
  const cursorAt = async (r) => `${(await exec(`SELECT ROUND(UNIX_TIMESTAMP(confirmed_at)*1000) FROM persistent_agent_command WHERE command_id='${uuid(r.n, r.tag)}';`)).trim()}.${uuid(r.n, r.tag)}`;
  const hiddenSpan = (n0, count, tag, from, step) => Array.from({ length: count }, (_, i) => ({ n: n0 + i, tag, sender: SENDERS[i % SENDERS.length],
    to: [VIEWERS[1]], text: 'h' + (n0 + i), ageSec: from - i * step }));
  for (const [id, name, insert, read, tag, wanted, gapId, deltaId, pageId] of [
    ['S0-8', 'chat', insertChat, chatRead, 11, (r) => r.text, 'S0-11', 'S0-14', 'S0-16'],
    ['S0-9', 'voice', insertVoice, voiceRead, 21, (r) => uuid(r.n, r.tag + 1), 'S0-12', 'S0-15', 'S0-17'],
  ]) {
    await reset();
    const old = Array.from({ length: 100 }, (_, i) => ({ n: 1 + i, tag, sender: SENDERS[i % SENDERS.length], to: [V], text: 'old' + i, ageSec: 1500 - i }));
    await insert([...old, ...hiddenRows(1300, tag)]);
    const first = await read(null);
    const newest = { n: 900, tag, sender: SENDERS[0], to: [V], text: 'newest', ageSec: 1 };
    await insert([newest]);
    const second = await read(first.cursor);
    check(first.events.length === 0 && second.events.map(label).join() === wanted(newest),
      `${id} ${name}: empty first read (600 hidden rows) -> next read returns only the new row for V`,
      `first=${first.events.length} cursor=${String(first.cursor).slice(0, 14)} second=${second.events.length}:${second.events.slice(0, 2).map(label).join()}`);

    await reset();
    const a0 = { n: 1, tag, sender: SENDERS[0], to: [V], text: 'a0', ageSec: 1500 }, z = { n: 901, tag, sender: SENDERS[1], to: [V], text: 'z', ageSec: 1 };
    await insert([a0, ...hiddenRows(1400, tag), z]);
    const once = await read(await cursorAt(a0));
    check(once.events.map(label).join() === wanted(z), `${id}b ${name}: cursor followed by 600 hidden rows -> V's next row in 1 read`,
      `got=${once.events.map(label).join() || 'none'} reset=${once.reset}`);

    await reset();
    await insert([a0, ...hiddenSpan(2000, 2000, tag, 1499, 0.5), z]);
    const gap = await read(await cursorAt(a0));
    check(gap.reset === true && gap.events.map(label).join() === wanted(z),
      `${gapId} ${name}: cursor 2000 rows behind -> 1 read returns the newest row for V with reset (re-entry, no old page)`,
      `events=${gap.events.length}:${gap.events.slice(0, 2).map(label).join()} reset=${gap.reset}`);

    await reset();
    const v1 = { n: 1, tag, sender: SENDERS[0], to: [V], text: 'v1', ageSec: 1500 }, v2 = { n: 3500, tag, sender: SENDERS[1], to: [V], text: 'v2', ageSec: 1 };
    await insert([v1, ...hiddenSpan(2000, 500, tag, 1400, 1)]);
    const r1 = await read(null);
    await insert([...hiddenSpan(3000, 200, tag, 800, 1), v2]);
    const r2 = await read(r1.cursor);
    check(r1.events.map(label).join() === wanted(v1) && r2.reset === false && r2.events.map(label).join() === wanted(v2),
      `${deltaId} ${name}: 500 hidden rows after V's row, then 200 more + 1 for V -> next read is a delta with that row`,
      `r1=${r1.events.map(label).join()} r2=${r2.events.map(label).join() || 'none'} reset=${r2.reset}`);

    for (const count of [119, 120, 121, 599]) {
      await reset();
      const page = Array.from({ length: count }, (_, i) => ({ n: 4000 + i, tag, sender: SENDERS[i % SENDERS.length], to: [V], text: 'p' + i, ageSec: 1400 - i }));
      await insert([a0, ...page]);
      const got = await read(await cursorAt(a0));
      const want = (count < 120 ? page : page.slice(-120)).map(wanted).join();
      check(got.reset === (count >= 120) && got.events.map(label).join() === want,
        `${pageId} ${name}: cursor followed by ${count} rows for V -> 1 read ${count < 120 ? 'is the delta' : 'returns the newest 120 with reset'}`,
        `events=${got.events.length} last=${got.events.length ? label(got.events.at(-1)) : 'none'} reset=${got.reset}`);
    }
  }

  // ⑩ coverage seconds of the newest LIMIT 600 rows (design v3.1 §2.3, r6): rows at R per second, >= 1000 rows;
  // the 600 rows the viewer-independent SQL returns cover 600 / R seconds (resident=0 rows count, they are in the SQL).
  for (const rate of [8.8, 2]) {
    await reset();
    const total = 1100;
    await insertCommands(Array.from({ length: total }, (_, i) => {
      const sender = i % 5 === 4 ? OFFLINE_SENDER : SENDERS[i % SENDERS.length];
      return { id: uuid(i + 1, 30), sender, action: 'social_public', receipt: publicReceipt(sender, [VIEWERS[1]], 'c' + i), ageSec: (total - i) / rate };
    }));
    const outputs = [];
    await dashboardFeed(async (text) => { const out = await exec(text); outputs.push({ text, out }); return out; }).readPublicChatFeed({ characterId: V }, null);
    const feedOut = outputs.find((o) => /FROM persistent_agent_live_status s STRAIGHT_JOIN persistent_agent_command c/.test(o.text))?.out ?? '';
    const ats = feedOut.split(/\r?\n/).filter(Boolean).map((line) => Number(line.split('\t')[2]));
    const coverage = (Math.max(...ats) - Math.min(...ats)) / 1000 + 1 / rate, expected = 600 / rate;
    coverageReport[`R${rate}`] = { inserted: total, sqlRows: ats.length, coverageSec: r2(coverage), expectedSec: r2(expected) };
    check(ats.length === 600 && Math.abs(coverage - expected) <= 1 / rate,
      `S0-10 R=${rate}/s: newest LIMIT 600 rows cover 600/R seconds`, `rows=${ats.length} coverage=${r2(coverage)}s expected=${r2(expected)}s`);
  }
  console.log('COVERAGE ' + JSON.stringify(coverageReport));
  if (flag('measure')) await measure();
}

// Pre-S0 path (legacy SQL + selector) and the current dashboard code, interleaved in one run.
async function measure() {
  const V = VIEWERS[0];
  const report = {};
  const { decodeHexText } = dashboardFeed(exec);
  const paths = { legacy: (viewer) => legacyChatFeed(viewer, null, decodeHexText) };
  for (const [label, rowCount, filler] of [['700rows', 700, 2000], ['50rows', 50, 2000], ['700rows_31status', 700, 0]]) {
    await reset({ filler });
    await insertCommands(Array.from({ length: rowCount }, (_, i) => ({
      id: uuid(i + 1, 10), sender: SENDERS[i % SENDERS.length], action: 'social_public',
      receipt: publicReceipt(SENDERS[i % SENDERS.length], [V, VIEWERS[1]], 'x' + i), ageSec: rowCount - i,
    })));
    const current = dashboardFeed(exec);
    paths.current = (viewer) => current.readPublicChatFeed({ characterId: viewer }, null);
    const times = { legacy: [], current: [] };
    for (let i = 0; i < 320; i += 1) for (const name of ['legacy', 'current']) {
      const t0 = performance.now();
      await paths[name](V);
      if (i >= 20) times[name].push(performance.now() - t0);
    }
    for (const name of ['legacy', 'current'])
      report[`${label}_${name}`] = { p50: r2(pct(times[name], 0.5)), p95: r2(pct(times[name], 0.95)), liveStatusRows: 20 + 10 + 1 + filler };
    // 500 / 1000 simultaneous readers (Dashboard restart storm) through the Dashboard pool defaults (8 connections, queue 64).
    for (const size of [500, 1000]) for (const name of ['legacy', 'current']) {
      const c = counting(), fresh = dashboardFeed(c.sql);
      const read = name === 'legacy' ? (viewer) => legacyChatFeed(viewer, null, decodeHexText).finally(() => c.log.push('legacy'))
        : (viewer) => fresh.readPublicChatFeed({ characterId: viewer }, null);
      const loop = monitorEventLoopDelay({ resolution: 1 });
      loop.enable();
      const t0 = performance.now(), lat = [];
      const outcomes = await Promise.allSettled(Array.from({ length: size }, (_, i) => {
        const started = performance.now();
        return read(VIEWERS[i % VIEWERS.length]).finally(() => lat.push(performance.now() - started));
      }));
      loop.disable();
      report[`${label}_storm${size}_${name}`] = { sql: c.log.length, errors: outcomes.filter((o) => o.status === 'rejected').length,
        firstError: String(outcomes.find((o) => o.status === 'rejected')?.reason?.message ?? '').slice(0, 80) || null,
        p50: r2(pct(lat, 0.5)), p95: r2(pct(lat, 0.95)), wallMs: r2(performance.now() - t0), eventLoopMaxMs: r2(loop.max / 1e6) };
    }
    // The same 500 readers arriving one I/O turn apart (HTTP-like): SQL count stays bounded.
    const c2 = counting(), stagger = dashboardFeed(c2.sql), pending = [];
    for (let i = 0; i < 500; i += 1) {
      pending.push(stagger.readPublicChatFeed({ characterId: VIEWERS[i % VIEWERS.length] }, null).catch(() => null));
      await new Promise((resolve) => setImmediate(resolve));
    }
    await Promise.all(pending);
    report[label + '_staggered500_current'] = { sql: c2.log.length };
  }
  // Voice feed (700 clips): pre-S0 = per reader the old feed SQL + blocks + own rejections (3 SQL);
  // current = the real service feed (shared feed SQL + per reader blocks + own rejections).
  await reset();
  const nowMs = Date.now();
  await insertCommands(Array.from({ length: 700 }, (_, i) => ({ id: uuid(i + 1, 40), sender: SENDERS[i % SENDERS.length], action: 'social_voice',
    receipt: voiceReceipt(SENDERS[i % SENDERS.length], uuid(i + 1, 41), [V, VIEWERS[1]]), ageSec: 700 - i })));
  for (let i = 0; i < 700; i += 200)
    await exec(`INSERT INTO web_social_voice (voice_id,command_id,account_id,char_id,mime_type,file_ext,byte_size,duration_ms,created_at) VALUES ${
      Array.from({ length: Math.min(200, 700 - i) }, (_, k) => i + k).map((k) => `(${q(uuid(k + 1, 41))},${q(uuid(k + 1, 40))},${2000000 + SENDERS[k % SENDERS.length]},${SENDERS[k % SENDERS.length]},'audio/webm','webm',1000,${VOICE_MS},${nowMs - (700 - k) * 1000})`).join(',')};`);
  const voiceConfig = { verified: true, retentionMs: 86400000, ...resolveVoiceLimits({}) };
  const voiceFeedOf = (sqlFn) => createVoiceMessageService({ sql: sqlFn, decodeHexText, voiceRoot: tmpdir(),
    readPublicChatCapability: async () => ({ outbound: true, reason: null }), json: () => {}, fs: {}, runtimeMode: 'isolated-test', config: voiceConfig }).feed;
  const { selectVoiceFeed } = await import(toUrl(join(stack, 'dashboard/voice-message-contract.mjs')));
  // Pre-S0 voice feed: the three SQL, then the old per-reader parse + selection.
  const legacyVoice = (sqlFn) => async (viewer, account = 2000000 + viewer) => {
    const since = Date.now() - 30 * 60000;
    const [feedOut, blockedOut] = await Promise.all([
      sqlFn(`SELECT c.command_id,c.char_id,ROUND(UNIX_TIMESTAMP(c.confirmed_at)*1000),HEX(c.result_json),v.voice_id,v.char_id,v.created_at FROM web_social_voice v FORCE INDEX (created_idx) STRAIGHT_JOIN persistent_agent_command c ON c.command_id=v.command_id AND c.char_id=v.char_id WHERE v.created_at>=${since} AND c.action='social_voice' AND c.command_status='CONFIRMED' AND c.result_json IS NOT NULL ORDER BY c.confirmed_at,c.command_id LIMIT 600;`),
      sqlFn(`SELECT blocked_char_id FROM web_social_blocks WHERE account_id=${account} LIMIT 20;`),
      sqlFn(`SELECT v.voice_id,c.command_status,c.reason_code FROM web_social_voice v JOIN persistent_agent_command c ON c.command_id=v.command_id AND c.char_id=v.char_id WHERE v.char_id=${viewer} AND v.created_at>=${since} AND c.command_status='REJECTED' LIMIT 20;`),
    ]);
    const rows = feedOut.split(/\r?\n/).filter(Boolean).map((line) => { const p = line.split('\t'); return [p[0], p[1], p[2], decodeHexText(p[3]), p[4], p[5], p[6]]; });
    return selectVoiceFeed(rows, viewer, null, { blocked: new Set(blockedOut.split(/\r?\n/).filter(Boolean).map(Number)), config: voiceConfig, now: Date.now() });
  };
  const voicePaths = { legacy: legacyVoice(exec), current: ((feed) => (viewer) => feed({ accountId: 2000000 + viewer, characterId: viewer }, null))(voiceFeedOf(exec)) };
  const voiceTimes = { legacy: [], current: [] };
  for (let i = 0; i < 220; i += 1) for (const name of ['legacy', 'current']) {
    const t0 = performance.now();
    await voicePaths[name](V);
    if (i >= 20) voiceTimes[name].push(performance.now() - t0);
  }
  for (const name of ['legacy', 'current'])
    report[`voice700_${name}`] = { p50: r2(pct(voiceTimes[name], 0.5)), p95: r2(pct(voiceTimes[name], 0.95)) };
  // N different accounts at once (cold block cache), then the same N again (warm); route = handle() with the retention sweep.
  const voiceStorm = async (key, size, read, c) => {
    const log = c.log;
    const t0 = performance.now(), lat = [], from = log.length;
    const outcomes = await Promise.allSettled(Array.from({ length: size }, (_, i) => {
      const started = performance.now();
      return read(VIEWERS[i % VIEWERS.length], 3000000 + i).finally(() => lat.push(performance.now() - started));
    }));
    await c.settled();
    report[key] = { sql: log.length - from, errors: outcomes.filter((o) => o.status === 'rejected').length,
      firstError: String(outcomes.find((o) => o.status === 'rejected')?.reason?.message ?? '').slice(0, 80) || null,
      p50: r2(pct(lat, 0.5)), p95: r2(pct(lat, 0.95)), wallMs: r2(performance.now() - t0) };
  };
  for (const size of [500, 1000]) {
    const legacyLog = counting();
    await voiceStorm(`voice700_storm${size}_legacy`, size, legacyVoice(legacyLog.sql), legacyLog);
    const currentLog = counting(), feed = voiceFeedOf(currentLog.sql);
    const read = (viewer, account) => feed({ accountId: account, characterId: viewer }, null);
    await voiceStorm(`voice700_storm${size}_current`, size, read, currentLog);
    await voiceStorm(`voice700_storm${size}_current_warm`, size, read, currentLog);
    const routeLog = counting(), service = createVoiceMessageService({ sql: routeLog.sql, decodeHexText, voiceRoot: tmpdir(),
      readPublicChatCapability: async () => ({ outbound: true, reason: null }), json: () => {}, fs: {}, runtimeMode: 'isolated-test', config: voiceConfig });
    await voiceStorm(`voice700_route${size}_current`, size, (viewer, account) => service.handle(new URL('http://127.0.0.1/api/social/voice-feed'),
      { method: 'GET', headers: {} }, {}, { accountId: account, characterId: viewer }), routeLog);
  }
  report.coverage = coverageReport;
  console.log('MEASURE ' + JSON.stringify(report));
  const out = arg('measure-out', '');
  if (out) writeFileSync(out, JSON.stringify(report, null, 2));
}

