// Replay the real Life SQL reader, projection and DOM writer in memory.
// This verifies the Web contract, not Native DB durability or live Player proof.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import vm from 'node:vm';
import { projectNativeFarmStats } from '../ops/ro-stack/web-observation.mjs';
import { resolveItemAsset } from '../ops/ro-stack/ro-asset-resolver.mjs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const dashboard = read('ops/ro-stack/dashboard.mjs');
const reader = dashboard.slice(dashboard.indexOf('async function readNativeFarmStats('),
  dashboard.indexOf('// --- SERVER_AGENT authoritative read model'));
const app = read('ops/ro-stack/dashboard/app.js');
const setLoot = app.slice(app.indexOf('function setLoot('), app.indexOf('const supplyRuleLabels'));
const startAt = '2026-10-15 12:00:00.000', stopAt = '2026-10-15 15:00:00.000';

function fixture({ isTest = false } = {}) {
  const db = new DatabaseSync(':memory:');
  // Deliberately use +08:00 Life time; UTC now would be 08:00, before start.
  db.function('UNIX_TIMESTAMP', value => value ? Date.parse(value.replace(' ', 'T') + '+08:00') / 1000 : null);
  db.function('LIFE_NOW', precision => {
    assert.equal(precision, 3); return '2026-10-15 16:00:00.000';
  });
  db.function('JSON_TYPE', value => Number.isInteger(value) ? 'INTEGER' : typeof value);
  db.function('LEAST', { varargs: true }, (...values) => values.sort()[0]);
  db.exec(`CREATE TABLE web_account_flags(account_id INTEGER, is_test INTEGER);
    CREATE TABLE persistent_life_session(session_id TEXT, account_id INTEGER,
      char_id INTEGER, status TEXT, ended_at TEXT);
    CREATE TABLE persistent_life_event(event_id INTEGER PRIMARY KEY, session_id TEXT,
      char_id INTEGER, occurred_at TEXT, event_type TEXT, facts TEXT);
    CREATE TABLE persistent_agent_combat_event(event_id INTEGER PRIMARY KEY, facts TEXT);
    INSERT INTO persistent_life_session VALUES('s', 3, 7, 'ACTIVE', NULL);`);
  db.prepare('INSERT INTO web_account_flags VALUES(3, ?)').run(Number(isTest));
  const life = (id, type, facts = {}, at = startAt, char = 7, session = 's') => db.prepare(
    'INSERT INTO persistent_life_event VALUES(?, ?, ?, ?, ?, ?)')
    .run(id, session, char, at, type, JSON.stringify(facts));
  life(10, 'FARM_SESSION_STARTED', { baseExp: 100, jobExp: 50 });
  const reward = (id, amount, at = startAt, char = 7, session = 's') =>
    life(id, 'ZENY_ACQUIRED', { amount, source: 'rathena.mob.drop' }, at, char, session);
  const context = { sql: async query => {
    assert.doesNotMatch(query, /persistent_agent_combat_event|UTC_TIMESTAMP/);
    return db.prepare(query.replaceAll('CURRENT_TIMESTAMP(3)', 'LIFE_NOW(3)')).all().map(row =>
      Object.values(row).map(value => value ?? 'NULL').join('\t')).join('\n');
  }, parseLifeEventFacts: JSON.parse, farmStatsLootItemName: id => `Item ${id}`, resolveItemAsset,
  persistentLifeEventSchemaUnavailable: error => /persistent_life_event/.test(error.message) };
  vm.createContext(context); vm.runInContext(reader, context);
  const pickup = (id, itemId, amount, at = startAt) => life(id, 'LOOT_ACQUIRED', { itemId, amount }, at);
  return { db, life, reward, pickup, read: () => context.readNativeFarmStats(7) };
}

test('Life Zeny uses session/event boundaries, numeric amounts and connection-local time', async t => {
  const f = fixture(); t.after(() => f.db.close());
  f.reward(9, 900, '2026-10-15 11:59:59.999');
  f.reward(11, 18); f.reward(12, 18, stopAt);
  f.reward(13, 800, startAt, 8);
  f.reward(14, 800, startAt, 7, 'other-session');
  f.life(15, 'MONSTER_ZENY', { amount: 500 });
  f.reward(16, 500, '2026-10-15 16:00:00.001');
  f.reward(17, -18); f.reward(18, 1.5); f.reward(19, '18');
  assert.equal((await f.read()).zenyGained, 36);
  assert.throws(() => f.reward(11, 18), /UNIQUE/);
  assert.equal((await f.read()).zenyGained, 36, 'reload does not accumulate again');
});

test('pruned or absent combat outlet preserves full Life totals beyond two hours and 5000 events', async t => {
  const f = fixture(); t.after(() => f.db.close());
  f.pickup(11, 4001, 3);
  for (let i = 0; i < 5001; i++) {
    f.reward(20 + i, 1);
    f.db.prepare('INSERT INTO persistent_agent_combat_event VALUES(?, ?)').run(i, '{}');
  }
  f.reward(5021, 18, stopAt);
  assert.equal((await f.read()).zenyGained, 5019);
  f.db.exec('DELETE FROM persistent_agent_combat_event');
  assert.equal((await f.read()).zenyGained, 5019);
  f.db.exec('DROP TABLE persistent_agent_combat_event');
  assert.equal((await f.read()).zenyGained, 5019);
  assert.equal((await f.read()).cardsObtained, 3);
});

test('cards count canonical quantities and preserve the other aggregates', async t => {
  const f = fixture(); t.after(() => f.db.close());
  f.pickup(11, 4001, 2); f.pickup(12, 4001, 3);
  f.pickup(13, 4006, 1); f.pickup(14, 909, 50);
  f.life(15, 'MONSTER_KILL'); f.life(16, 'PLAYER_DEATH');
  const result = await f.read();
  assert.equal(result.cardsObtained, 6); assert.equal(result.zenyGained, 0);
  assert.equal(result.kills, 1); assert.equal(result.deaths, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(result.items)), [
    { name: 'Item 909', amount: 50 }, { name: 'Item 4001', amount: 5 }, { name: 'Item 4006', amount: 1 }]);
  const projected = projectNativeFarmStats({ custom: 9 }, result, { baseExp: 123, jobExp: 57, zeny: 999999 });
  assert.equal(projected.zenyGained, 0); assert.equal(projected.cardsObtained, 6);
  assert.equal(projected.baseExpGained, 23); assert.equal(projected.jobExpGained, 7);
  assert.equal(projected.custom, 9); assert.equal(projected.items, result.items);
});

test('stop freezes rewards by event ID; next farm in the same Life session starts at zero', async t => {
  const f = fixture(); t.after(() => f.db.close());
  f.reward(11, 18); f.pickup(12, 4001, 2);
  f.life(13, 'FARM_SESSION_STOPPED', { baseExp: 123, jobExp: 57 }, stopAt);
  f.reward(14, 300, stopAt); f.pickup(15, 4001, 8, stopAt);
  assert.equal((await f.read()).zenyGained, 18); assert.equal((await f.read()).cardsObtained, 2);
  f.life(16, 'FARM_SESSION_STARTED', { baseExp: 123, jobExp: 57 }, '2026-10-15 15:30:00.000');
  assert.equal((await f.read()).zenyGained, 0); assert.equal((await f.read()).cardsObtained, 0);
});

test('Life end bounds rewards before a later stop in either the same or another session', async t => {
  const f = fixture(); t.after(() => f.db.close());
  f.reward(11, 18); f.pickup(12, 4001, 2);
  f.reward(13, 90, '2026-10-15 15:00:00.001');
  f.pickup(14, 4001, 8, '2026-10-15 15:00:00.001');
  f.db.prepare("UPDATE persistent_life_session SET status='ENDED', ended_at=?").run(stopAt);
  f.db.exec("INSERT INTO persistent_life_session VALUES('later', 3, 7, 'ENDED', '2026-10-15 16:00:00.000')");
  f.life(15, 'FARM_SESSION_STOPPED', {}, '2026-10-15 16:00:00.000', 7, 'later');
  assert.equal((await f.read()).zenyGained, 18); assert.equal((await f.read()).cardsObtained, 2);
  f.life(16, 'FARM_SESSION_STOPPED', {}, '2026-10-15 16:00:00.000');
  assert.equal((await f.read()).zenyGained, 18); assert.equal((await f.read()).cardsObtained, 2);
});

test('designated is_test Life session is readable; missing Life source stays unknown', async t => {
  // Native admission is covered by tools/life-session-rewards/test.ps1.
  // These are supplied rows after admission, never a live is_test acceptance.
  const f = fixture({ isTest: true }); t.after(() => f.db.close());
  assert.equal(f.db.prepare('SELECT is_test FROM web_account_flags').get().is_test, 1);
  f.reward(11, 18); f.pickup(12, 4001, 2);
  assert.equal((await f.read()).zenyGained, 18); assert.equal((await f.read()).cardsObtained, 2);
  f.db.exec('DROP TABLE persistent_life_event');
  assert.equal((await f.read()).available, false);
  const unknown = projectNativeFarmStats({ zenyGained: 999, cardsObtained: 99 }, { available: false },
    { serverAgentReadModel: true });
  assert.equal(unknown.zenyGained, null); assert.equal(unknown.cardsObtained, null);
});

test('only two labels change; real DOM writer uses server rewards and retains loot summary', () => {
  const html = read('ops/ro-stack/dashboard/index.html');
  const block = html.slice(html.indexOf('<div class="session-grid">', html.indexOf('本次掛機統計')),
    html.indexOf('id="lootSummary"'));
  assert.deepEqual([...block.matchAll(/<span>([^<]+)<\/span>/g)].map(m => m[1]),
    ['掛機時間', '擊倒怪物', '人物 EXP', '職業 EXP', 'Zeny', '卡片數量', '死亡次數', '補給狀態']);
  const nodes = new Map();
  const context = { $: selector => {
    if (!nodes.has(selector)) nodes.set(selector, { replaceChildren(...children) { this.children = children; } });
    return nodes.get(selector);
  }, document: { createElement: () => ({ append(...children) { this.children = children; } }) },
  localizedItemDisplayName: item => item.name };
  vm.createContext(context); vm.runInContext(setLoot, context);
  context.setLoot([{ name: '卡片', amount: 5 }, { name: '雜物', amount: 50 }], 12345, 5);
  assert.equal(nodes.get('#itemKinds').textContent, (12345).toLocaleString());
  assert.equal(nodes.get('#lootTotal').textContent, '5 張');
  assert.equal(nodes.get('#lootSummary').children.length, 2);
  context.setLoot([], null, null);
  assert.equal(nodes.get('#itemKinds').textContent, '同步中');
  assert.equal(nodes.get('#lootTotal').textContent, '同步中');
  assert.match(app, /setLoot\(state.items, state.zenyGained, state.cardsObtained\)/);
});
