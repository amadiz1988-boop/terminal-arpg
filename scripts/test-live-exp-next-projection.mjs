import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
import { projectLiveSnapshot } from '../ops/ro-stack/web-observation.mjs';
import { createPushReadModel } from '../ops/ro-stack/dashboard-push-read-model.mjs';

const dashboard = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
function actual(source, name) {
  const match = source.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'));
  assert.ok(match, `missing function ${name}`);
  return match[0];
}
function fixture({ next = [1000, 2000, 0, 0], oldSchema = false, failure = null } = {}) {
  const nodes = new Map();
  const queries = [];
  const row = [9, 11, 30, 20, 1, 250, 1000, 10, 11, 12, 13, 14, 15, 16, 17];
  const context = vm.createContext({
    sql: async (query) => {
      queries.push(query);
      if (!query.includes('FROM persistent_agent_live_character')) return '';
      if (failure) throw failure;
      if (oldSchema && query.includes('base_exp_next')) throw Error("Unknown column 'base_exp_next' in 'SELECT'");
      return [...row, ...(oldSchema ? [] : next)].join('\t');
    },
    $: (selector) => {
      if (!nodes.has(selector)) nodes.set(selector, { style: {} });
      return nodes.get(selector);
    },
    window: {}, nativeLogCharacterId: 2, updateNativeLogMap: () => {}, jobNames: {}, mapNames: {},
    pct: (v, m) => `${m > 0 ? Math.min(100, v / m * 100) : 0}%`,
  });
  // G8L-211: currentCharacterLiveSnapshot is a projection of pushed relay frames (no SQL). The SQL read model that still
  // parses persistent_agent_live_character is replayed as written; the pushed leg is covered by its own test below.
  const functions = ['persistentAgentReadModelSchemaUnavailable', 'parseLiveCharacterRow',
    'parseLiveInventoryRows', 'parseLiveSkillRows', 'parseLiveEntityRows', 'parseLiveQuestRows',
    'readServerAgentReadModel'].map((name) => actual(dashboard, name));
  functions.push(...['finiteNumber', 'expProgressText', 'expProgressDetail', 'setCharacterHeader'].map((name) => actual(app, name)));
  vm.runInContext(functions.join('\n'), context);
  return { context, nodes, queries,
    snapshot: async () => (await vm.runInContext('readServerAgentReadModel(2)', context)).character,
    render: (snapshot) => {
      context.snapshot = snapshot;
      vm.runInContext('setCharacterHeader({charId:2,name:"fixture",classId:1}, snapshot)', context);
    },
  };
}

test('Native EXP requirements pass through SQL, read model, interests and header', async () => {
  const f = fixture();
  const snapshot = await f.snapshot();
  assert.equal(snapshot.baseExpMax, 1000);
  assert.equal(snapshot.jobExpMax, 2000);
  for (const interest of ['COMBAT_PAGE', 'IDLE_PAGE', 'INVENTORY_PAGE', 'QUEST_PAGE']) {
    const projected = projectLiveSnapshot(snapshot, interest);
    assert.equal(projected.baseExpMax, 1000);
    assert.equal(projected.jobExpMax, 2000);
    f.render(projected);
    assert.match(f.nodes.get('#baseExp').textContent, /25\.0%/);
    assert.match(f.nodes.get('#jobExp').textContent, /50\.0%/);
    assert.equal(f.nodes.get('#baseBar').style.width, '25%');
  }
  assert.equal(f.queries.filter((q) => q.includes('FROM persistent_agent_live_character')).length, 1);
});

test('pushed Native frame carries EXP requirements through the push snapshot, interests and header', async () => {
  const f = fixture();
  const frame = { f: { nxt: [1000, 2000], exp: [250, 1000], lv: [30, 20], job: 1, map: 'prt_fild08', x: 12, y: 34, name: 'fixture' },
    epoch: 'e1', seq: 1, updatedAt: 1000, sentAt: {} };
  const snapshot = createPushReadModel({ mirror: (id) => id === 2 ? frame : null }).snapshot({ characterId: 2, characterName: 'fixture' });
  assert.equal(snapshot.baseExpMax, 1000);
  assert.equal(snapshot.jobExpMax, 2000);
  for (const interest of ['COMBAT_PAGE', 'IDLE_PAGE', 'INVENTORY_PAGE', 'QUEST_PAGE']) {
    const projected = projectLiveSnapshot(snapshot, interest);
    assert.equal(projected.baseExpMax, 1000);
    f.render(projected);
    assert.match(f.nodes.get('#baseExp').textContent, /25\.0%/);
    assert.match(f.nodes.get('#jobExp').textContent, /50\.0%/);
  }
});

// I-22 (was a skipped product gap): Native frames carry no max flags, only nxt = pc_nextbaseexp/pc_nextjobexp, and Native
// returns the sentinel MAX_LEVEL_BASE_EXP 99999999 / MAX_LEVEL_JOB_EXP 999999999 exactly when pc_is_maxbaselv/pc_is_maxjoblv
// (pc.cpp), the same predicate the SQL writer stores in base_level_maxed/job_level_maxed. The push read model derives the
// flags from that sentinel, with no SQL and no timer.
const pushedFrame = (nxt) => ({ f: { nxt, exp: [0, 0], lv: [99, 50], job: 1 }, epoch: 'e1', seq: 1, updatedAt: 1000, sentAt: {} });
const pushedSnapshot = (nxt) => createPushReadModel({ mirror: () => pushedFrame(nxt) }).snapshot({ characterId: 2 });

for (const [baseMax, jobMax] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
  test(`pushed snapshot max flags equal the SQL path for the same Native values: ${baseMax}/${jobMax}`, async () => {
    const next = [baseMax ? 99999999 : 1000, jobMax ? 999999999 : 2000];
    const sqlProjected = projectLiveSnapshot(await fixture({ next: [...next, baseMax, jobMax] }).snapshot(), 'COMBAT_PAGE');
    const snapshot = pushedSnapshot(next);
    assert.equal(snapshot.baseLevelMaxed, Boolean(baseMax));
    assert.equal(snapshot.jobLevelMaxed, Boolean(jobMax));
    assert.equal(snapshot.baseLevelMaxed, sqlProjected.baseLevelMaxed);
    assert.equal(snapshot.jobLevelMaxed, sqlProjected.jobLevelMaxed);
    const f = fixture();
    f.render(projectLiveSnapshot(snapshot, 'COMBAT_PAGE'));
    assert.equal(f.nodes.get('#baseExp').textContent === 'MAX', Boolean(baseMax));
    assert.equal(f.nodes.get('#jobExp').textContent === 'MAX', Boolean(jobMax));
    if (baseMax) assert.equal(f.nodes.get('#baseBar').style.width, '100%');
  });
}

test('pushed snapshot without nxt sets no max flag, so the header never shows MAX', () => {
  const snapshot = createPushReadModel({ mirror: () => ({ f: { lv: [99, 50] }, epoch: 'e1', seq: 1, updatedAt: 1000, sentAt: {} }) }).snapshot({ characterId: 2 });
  assert.equal('baseLevelMaxed' in snapshot, false);
  assert.equal('jobLevelMaxed' in snapshot, false);
  const f = fixture();
  f.render(snapshot);
  assert.notEqual(f.nodes.get('#baseExp').textContent, 'MAX');
});

test('client full/delta projection carries the same max flags as the server push snapshot', () => {
  const { StateDelta } = globalThis;
  for (const nxt of [[1000, 2000], [99999999, 2000], [1000, 999999999], [99999999, 999999999]]) {
    const projected = StateDelta.project({ nxt, lv: [99, 50] }, 2, null, true);
    const snapshot = pushedSnapshot(nxt);
    assert.equal(projected.derived.baseLevelMaxed, nxt[0] === 99999999);
    assert.equal(snapshot.baseLevelMaxed, projected.derived.baseLevelMaxed);
    assert.equal(projected.derived.jobLevelMaxed, nxt[1] === 999999999);
    assert.equal(snapshot.jobLevelMaxed, projected.derived.jobLevelMaxed);
  }
});

for (const [baseMax, jobMax] of [[1, 0], [0, 1], [1, 1]]) {
  test(`Native max flags independently display MAX with positive requirements: ${baseMax}/${jobMax}`, async () => {
    const f = fixture({ next: [99999999, 999999999, baseMax, jobMax] });
    const projected = projectLiveSnapshot(await f.snapshot(), 'COMBAT_PAGE');
    assert.equal(projected.baseLevelMaxed, Boolean(baseMax));
    assert.equal(projected.jobLevelMaxed, Boolean(jobMax));
    f.render(projected);
    for (const [kind, maxed] of [['base', baseMax], ['job', jobMax]]) {
      const node = f.nodes.get(`#${kind}Exp`);
      assert.equal(node.textContent === 'MAX', Boolean(maxed));
      if (maxed) {
        assert.equal(node.title, '已達最高等級');
        assert.equal(f.nodes.get(`#${kind}Bar`).style.width, '100%');
      }
    }
  });
}

for (const next of [['NULL', 'NULL', 'NULL', 'NULL'], [0, 0, 0, 0]]) {
  test(`missing or zero requirement never infers a level cap: ${next[0]}`, async () => {
    const f = fixture({ next });
    f.render(await f.snapshot());
    assert.match(f.nodes.get('#baseExp').textContent, /同步中/);
    assert.match(f.nodes.get('#jobExp').textContent, /同步中/);
    assert.equal(f.nodes.get('#baseBar').style.width, '0%');
  });
}

test('old schema preserves existing character read model', async () => {
  const f = fixture({ oldSchema: true });
  const snapshot = await f.snapshot();
  assert.equal(snapshot.baseLevel, 30);
  assert.equal(snapshot.str, 10);
  assert.equal(snapshot.baseExpMax, null);
  assert.equal(snapshot.baseLevelMaxed, false);
  assert.equal(f.queries.filter((q) => q.includes('FROM persistent_agent_live_character')).length, 2);
  f.render(snapshot);
  assert.match(f.nodes.get('#baseExp').textContent, /同步中/);
});

test('unrelated SQL errors propagate without a legacy fallback', async () => {
  const error = Error('connection lost');
  const f = fixture({ failure: error });
  await assert.rejects(f.snapshot(), /connection lost/);
  assert.equal(f.queries.filter((q) => q.includes('FROM persistent_agent_live_character')).length, 1);
});

test('partial browser updates carry both max flags in the vitals domain', () => {
  const block = app.match(/const liveFieldsByStateDomain = Object\.freeze\(\{[^]*?\n\}\);/)[0];
  const context = vm.createContext({ characterBaseStatKeys: [] });
  vm.runInContext(`${block}\nthis.fields = liveFieldsByStateDomain.vitals;`, context);
  assert.ok(context.fields.includes('baseLevelMaxed'));
  assert.ok(context.fields.includes('jobLevelMaxed'));
});

test('migration adds nullable fields without rewriting existing rows', () => {
  const ddl = readFileSync(new URL('../ops/ro-stack/sql/016-live-character-exp-next.sql', import.meta.url), 'utf8');
  for (const field of ['base_exp_next', 'job_exp_next', 'base_level_maxed', 'job_level_maxed']) {
    assert.match(ddl, new RegExp(`ADD COLUMN IF NOT EXISTS .${field}. [^,;]+ NULL`));
  }
  assert.doesNotMatch(ddl, /\b(?:UPDATE|DELETE|INSERT|DROP)\b/i);
});
