// Offline replay of the real SQL reader, projection and DOM writer. No live DB.
// Supplied rows only: Native physical retention and is_test Life exclusion are
// external blockers, not covered by this fixture or its >5000-row assertion.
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

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.function('UNIX_TIMESTAMP', value => value ? Date.parse(value.replace(' ', 'T') + 'Z') / 1000 : null);
  db.function('UTC_TIMESTAMP', precision => {
    assert.equal(precision, 3); return '2026-10-15 16:00:00.000';
  });
  db.function('JSON_UNQUOTE', value => value);
  db.function('JSON_TYPE', value => Number.isInteger(value) ? 'INTEGER' : typeof value);
  db.function('LEAST', { varargs: true }, (...values) => values.sort()[0]);
  db.exec(`CREATE TABLE persistent_life_session(session_id TEXT, account_id INTEGER,
      char_id INTEGER, status TEXT, ended_at TEXT);
    CREATE TABLE persistent_life_event(event_id INTEGER PRIMARY KEY, session_id TEXT,
      char_id INTEGER, occurred_at TEXT, event_type TEXT, facts TEXT);
    CREATE TABLE persistent_agent_combat_event(event_id TEXT UNIQUE, account_id INTEGER,
      char_id INTEGER, occurred_at TEXT, event_type TEXT, source TEXT, facts TEXT);
    INSERT INTO persistent_life_session VALUES('s', 3, 7, 'ACTIVE', NULL);`);
  const life = (id, type, facts = {}, at = startAt, char = 7) => db.prepare(
    'INSERT INTO persistent_life_event VALUES(?, ?, ?, ?, ?, ?)')
    .run(id, 's', char, at, type, JSON.stringify(facts));
  life(1, 'FARM_SESSION_STARTED', { baseExp: 100, jobExp: 50 });
  const reward = (id, amount, at = startAt, patch = {}) => db.prepare(
    'INSERT INTO persistent_agent_combat_event VALUES(?, ?, ?, ?, ?, ?, ?)')
    .run(id, patch.accountId ?? 3, patch.charId ?? 7, at, patch.type ?? 'MONSTER_ZENY',
      patch.source ?? 'rathena.mob.drop', JSON.stringify({ amount,
        attribution: 'SINGLE_DROP_OWNER_DIRECT_CREDIT_V1', evidenceKind: 'MOB_DROP_ZENY_CREDITED', ...patch.facts }));
  const context = { sql: async query => db.prepare(query).all().map(row =>
    Object.values(row).map(value => value ?? 'NULL').join('\t')).join('\n'),
    parseLifeEventFacts: JSON.parse, farmStatsLootItemName: id => `Item ${id}`, resolveItemAsset,
    persistentLifeEventSchemaUnavailable: error => /persistent_life_event/.test(error.message) };
  vm.createContext(context); vm.runInContext(reader, context);
  const pickup = (id, itemId, amount, at = startAt) => {
    life(id, 'LOOT_ACQUIRED', { itemId, amount }, at);
    reward(`loot-${id}`, amount, at, { type: 'LOOT_ACQUIRED', source: 'rathena.inventory.pickup',
      facts: { itemId, evidenceKind: 'PA_PICKUP_INVENTORY_CONFIRMED' } });
  };
  return { db, life, reward, pickup, read: () => context.readNativeFarmStats(7) };
}

test('session Zeny counts credited drops without log-tail/age limits or wallet deltas', async t => {
  const f = fixture(); t.after(() => f.db.close());
  f.reward('old', 900, '2026-10-15 11:59:59.999');
  f.reward('a', 18); f.reward('b', 18, '2026-10-15 15:00:00.000');
  f.reward('foreign-char', 800, startAt, { charId: 8 });
  f.reward('foreign-account', 800, startAt, { accountId: 4 });
  f.reward('wallet', 500, startAt, { source: 'wallet.delta' });
  f.reward('uncredited', 500, startAt, { facts: { evidenceKind: 'INFERRED' } });
  f.reward('party', 500, startAt, { facts: { attribution: 'PARTY_SHARE' } });
  f.reward('future', 500, '2026-10-15 16:00:00.001');
  f.reward('negative', -18); f.reward('fraction', 1.5); f.reward('string', '18');
  assert.equal((await f.read()).zenyGained, 36);
  assert.throws(() => f.reward('a', 18), /UNIQUE/);
  assert.equal((await f.read()).zenyGained, 36, 'reload does not accumulate again');
  for (let i = 0; i < 5001; i++) f.reward(`tail-${i}`, 1);
  assert.equal((await f.read()).zenyGained, 5037, 'session totals exceed the 5000-row display tail');
});

test('cards count quantities by canonical category, preserving every other aggregate', async t => {
  const f = fixture(); t.after(() => f.db.close());
  f.pickup(2, 4001, 2); f.pickup(3, 4001, 3);
  f.pickup(4, 4006, 1); f.pickup(5, 909, 50);
  f.life(6, 'MONSTER_KILL'); f.life(7, 'PLAYER_DEATH');
  const result = await f.read();
  assert.equal(result.cardsObtained, 6);
  assert.equal(result.zenyGained, 0);
  assert.equal(result.kills, 1); assert.equal(result.deaths, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(result.items)), [
    { name: 'Item 909', amount: 50 }, { name: 'Item 4001', amount: 5 }, { name: 'Item 4006', amount: 1 }]);
  const projected = projectNativeFarmStats({ custom: 9 }, result, { baseExp: 123, jobExp: 57, zeny: 999999 });
  assert.equal(projected.zenyGained, 0); assert.equal(projected.cardsObtained, 6);
  assert.equal(projected.baseExpGained, 23); assert.equal(projected.jobExpGained, 7);
  assert.equal(projected.custom, 9); assert.equal(projected.items, result.items);
});

test('stop freezes both rewards; a new session excludes the previous run', async t => {
  const f = fixture(); t.after(() => f.db.close());
  f.reward('a', 18); f.reward('after-stop', 300, '2026-10-15 15:00:00.001');
  f.pickup(2, 4001, 2);
  f.life(3, 'FARM_SESSION_STOPPED', { baseExp: 123, jobExp: 57 }, stopAt);
  f.pickup(4, 4001, 8, '2026-10-15 15:00:00.001');
  assert.equal((await f.read()).zenyGained, 18);
  assert.equal((await f.read()).cardsObtained, 2);
  f.life(5, 'FARM_SESSION_STARTED', { baseExp: 123, jobExp: 57 }, '2026-10-15 15:30:00.000');
  assert.equal((await f.read()).zenyGained, 0);
  assert.equal((await f.read()).cardsObtained, 0);
});

test('session end without stop bounds Zeny; missing outlet preserves known stats', async t => {
  const f = fixture(); t.after(() => f.db.close());
  f.reward('a', 18); f.reward('after-end', 90, '2026-10-15 15:00:00.001');
  f.pickup(2, 4001, 2); f.pickup(3, 4001, 8, '2026-10-15 15:00:00.001');
  f.db.prepare("UPDATE persistent_life_session SET status='ENDED', ended_at=?").run(stopAt);
  // A later stop from a different Life session must not extend this run.
  f.db.exec("INSERT INTO persistent_life_session VALUES('later', 3, 7, 'ENDED', '2026-10-15 16:00:00.000')");
  f.life(4, 'FARM_SESSION_STOPPED', {}, '2026-10-15 16:00:00.000');
  f.db.exec("UPDATE persistent_life_event SET session_id='later' WHERE event_id=4");
  assert.equal((await f.read()).zenyGained, 18);
  assert.equal((await f.read()).cardsObtained, 2);
  f.db.exec('DROP TABLE persistent_agent_combat_event');
  const result = await f.read();
  assert.equal(result.available, true); assert.equal(result.zenyGained, null);
  assert.equal(result.cardsObtained, null); assert.equal(result.kills, 0);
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
