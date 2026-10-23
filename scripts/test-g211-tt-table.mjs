// G8L-211 TT-W: the command table itself. (1) Q1: command-table.mjs is the ONE source of commandRoutes / ownershipActions and its
// content is word for word what origin/main a91d7cba6 had; (2) every row is complete and has examples; (3) every legacy reason is
// still true (measured, not claimed); (4) every row's route exists and every quest-runtime route has a row; (5) the route registry
// of #260 matches the table - enabled only when docs/g211/flow-registry.json is in main.
// Prefixes: ROW_* STALE_LEGACY: LEGACY_EXPIRED: RATCHET_WIRED_IN_ALLOWLIST:. Anything else is a framework bug.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COMMAND_TABLE, commandRoutes, commandRoutePatterns, ownershipActionsFrom, LEGACY_REASONS, PACKAGE_DUE, REASON_OWNER } from '../ops/ro-stack/command-table.mjs';
import { isPlayerCommandRoute } from '../ops/ro-stack/item-action-admission.mjs';
import { AUCTION_ACTIONS } from '../ops/ro-stack/dashboard/auction-contract.mjs';
import { CHAT_ACTIONS } from '../ops/ro-stack/dashboard/public-chat-contract.mjs';
import { VOICE_ACTION } from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import { COMMAND_EXAMPLES } from './g211-tt/command-examples.mjs';
import { OWNERS } from './g211-tt/registers.mjs';
import { extractBaseSets } from './g211-tt/capture-base-pins.mjs';
import { checkRowComplete, checkLegacyEvidence, legacyEvidence, checkRegistry, checkWiredNotInAllowlist } from './lib/g211-tt/table-model.mjs';
import { readRepo, routeBlock, functionSource } from './lib/g211-tt/dashboard-slice.mjs';
import { createRealPage } from './lib/g211-tt/page.mjs';
import { gitShow, refExists, today, tableInBase } from './lib/g211-tt/base-ref.mjs';

const pins = JSON.parse(readFileSync(new URL('./g211-tt/pins/base-sets.json', import.meta.url), 'utf8'));
const deps = { AUCTION_ACTIONS, CHAT_ACTIONS, VOICE_ACTION };
const sources = { 'ops/ro-stack/dashboard.mjs': readRepo('ops/ro-stack/dashboard.mjs'), 'ops/ro-stack/gacha-transaction.mjs': readRepo('ops/ro-stack/gacha-transaction.mjs') };
const exists = path => existsSync(new URL(`../${path}`, import.meta.url));
const lines = failures => failures.join('\n');

// Q1 proves that moving the lists into the table changed nothing. It holds while origin/main has no command table; after the first merge the table
// is the baseline and the ratchet (test-g211-tt-ratchet: no live route deleted, new rows wired, legacy only down) is the comparison - a new
// row must be allowed to change the sets (review m1).
const q1 = { skip: tableInBase() ? 'origin/main has the command table: the ratchet is the comparison now' : false };
test('Q1: the table-derived sets are identical to origin/main a91d7cba6 (pinned snapshot)', q1, () => {
  assert.deepEqual([...commandRoutes], pins.commandRoutes, 'commandRoutes: same members, same order');
  assert.deepEqual(commandRoutePatterns.map(String), pins.commandRoutePatterns, 'the two regexes of isPlayerCommandRoute');
  assert.deepEqual([...ownershipActionsFrom(deps)], pins.ownershipActions, 'ownershipActions literal: same members, same order');
});

test('Q1: ... and identical to what `git show a91d7cba6:` evaluates to (when that commit is available)', { skip: tableInBase() ? q1.skip : refExists(pins.ref) ? false : `commit ${pins.ref} is not in this clone; the pinned snapshot above still applies` }, () => {
  const live = extractBaseSets(gitShow(pins.ref, 'ops/ro-stack/item-action-admission.mjs'), gitShow(pins.ref, 'ops/ro-stack/dashboard.mjs'), deps);
  assert.deepEqual([...commandRoutes], live.commandRoutes);
  assert.deepEqual(commandRoutePatterns.map(String), live.commandRoutePatterns);
  assert.deepEqual([...ownershipActionsFrom(deps)], [...live.ownershipActions]);
});

test('Q1: isPlayerCommandRoute answers exactly as the original function on every route, method and some strangers', q1, () => {
  const original = (path, method) => method === 'POST' && (new Set(pins.commandRoutes).has(path) ||
    /^\/api\/ro\/agents\/\d+\/ownership\/commands$/.test(path) || /^\/api\/quest-runtime\//.test(path));
  const paths = [...COMMAND_TABLE.map(row => row.path.replace(':id', '12')), ...pins.commandRoutes, '/api/ro/agents/12/ownership/commands', '/api/ro/agents/x/ownership/commands',
    '/api/quest-runtime/anything', '/api/quest-runtime', '/api/state', '/api/config', '/api/characters/release', '/api/ro/agents/12/ownership/commands/extra', '/api/gacha'];
  for (const path of paths) for (const method of ['POST', 'PUT', 'GET', 'DELETE'])
    assert.equal(isPlayerCommandRoute(path, method), original(path, method), `${method} ${path}`);
});

test('source: item-action-admission.mjs and dashboard.mjs read the table instead of keeping a second list', () => {
  assert.doesNotMatch(readRepo('ops/ro-stack/item-action-admission.mjs'), /const commandRoutes = new Set\(/);
  assert.match(readRepo('ops/ro-stack/item-action-admission.mjs'), /import \{ commandRoutes, commandRoutePatterns \} from '\.\/command-table\.mjs'/);
  assert.ok(/const ownershipActions = new Set\(ownershipActionsFrom\(\{ AUCTION_ACTIONS, CHAT_ACTIONS, VOICE_ACTION \}\)\);/.test(sources['ops/ro-stack/dashboard.mjs']));
});

const ctx = { cells: new Set(Object.keys(createRealPage().StateApply.CELLS)), owners: new Set(OWNERS), today: today(), rules: { packageDue: PACKAGE_DUE, reasonOwner: REASON_OWNER } };
test('table: unique ids, frozen, every row complete, every row has examples (the COUNT of rows belongs to the ratchet: legacy only down, new rows wired)', () => {
  assert.equal(new Set(COMMAND_TABLE.map(row => row.id)).size, COMMAND_TABLE.length, 'ROW_DUP: ids are unique');
  assert.ok(Object.isFrozen(COMMAND_TABLE) && COMMAND_TABLE.every(row => Object.isFrozen(row)));
  assert.deepEqual(Object.keys(COMMAND_EXAMPLES).sort(), COMMAND_TABLE.map(row => row.id).sort(), 'ROW_INCOMPLETE: examples and rows are the same ids');
  const failures = COMMAND_TABLE.flatMap(row => checkRowComplete(row, COMMAND_EXAMPLES[row.id], ctx));
  assert.deepEqual(failures, [], lines(failures));
});

test('F052 handoff changes ownership only and keeps the skill setting fail closed', () => {
  const row = COMMAND_TABLE.find(row => row.id === 'skill.automation');
  assert.equal(row.owner, 'N-SKILLCFG');
  assert.ok(OWNERS.includes(row.owner));
  assert.equal(PACKAGE_DUE[row.owner].due, '2026-10-30');
  assert.equal(row.until, '2026-11-06');
  assert.equal(row.native, null);
  assert.equal(row.status, 'legacy');
  assert.equal(row.path, '/api/skill-automation');
});

test('table: rows of one route do not overlap (same method+path => distinct match values)', () => {
  const byRoute = Map.groupBy(COMMAND_TABLE, row => `${row.method} ${row.path}`);
  for (const [route, rows] of byRoute) {
    if (rows.length === 1) continue;
    const keys = rows.map(row => JSON.stringify(row.match));
    assert.ok(rows.every(row => row.match), `ROW_INCOMPLETE: ${route} has several rows, each needs a match`);
    assert.equal(new Set(keys).size, keys.length, `ROW_INCOMPLETE: ${route} has two rows with the same match`);
  }
});

// G211_TT_ALLOWLIST / G211_TT_REGISTRY point at another file (mutation runs feed synthetic ones; production CI never sets them).
const allowlistFile = 'scripts/handler-native-wait-allowlist.json';
const allowlistPath = process.env.G211_TT_ALLOWLIST || fileURLToPath(new URL(`../${allowlistFile}`, import.meta.url));
const allowlist = existsSync(allowlistPath) ? JSON.parse(readFileSync(allowlistPath, 'utf8')).entries : null;
const evidenceCtx = {
  allowlist, commandRoutes, isPlayerCommandRoute, actions: exists('docs/g211/native-contract/command-actions.json')
    ? JSON.parse(readFileSync(new URL('../docs/g211/native-contract/command-actions.json', import.meta.url), 'utf8')).actions : null,
  routeBlock: (path, method) => routeBlock(sources['ops/ro-stack/dashboard.mjs'], path, method) ?? routeBlock(sources['ops/ro-stack/gacha-transaction.mjs'], path, method),
};
test('legacy: every legacy reason is still true where it can be measured', () => {
  const failures = COMMAND_TABLE.flatMap(row => checkLegacyEvidence(row, evidenceCtx));
  assert.deepEqual(failures, [], `delete the reason from the row (or make the row wired):\n${lines(failures)}`);
  if (!allowlist) console.log('WARN: #276 handler-native-wait-allowlist.json is not in main: reason waits-native is not measured');
  if (!evidenceCtx.actions) console.log('WARN: pinned command-actions.json is pending (TT-N): reasons no-native-result / stop-first-in-web are not measured');
});

test('legacy: the measurable reasons (reads-world, not-in-commandRoutes, not-gated) are claimed exactly where the scan finds them', () => {
  const problems = [];
  for (const row of COMMAND_TABLE.filter(entry => entry.status === 'legacy')) {
    for (const reason of row.legacy) assert.ok(LEGACY_REASONS.includes(reason), `ROW_INCOMPLETE:${row.id} ${reason}`);
    for (const reason of ['reads-world', 'not-in-commandRoutes', 'not-gated']) {
      const truth = legacyEvidence(row, reason, evidenceCtx), claimed = row.legacy.includes(reason);
      // The generic ownership route is one shared block for 17 rows; what each action reads is decided in queueOwnershipCommand (W-GATE).
      if (truth === null) { if (!row.path.includes(':id')) problems.push(`UNMEASURED:${row.id} ${reason}`); }
      else if (truth && !claimed) problems.push(`MISSING_LEGACY:${row.id} ${reason} is true but not listed`);
      else if (!truth && claimed) problems.push(`STALE_LEGACY:${row.id} ${reason}`);
    }
  }
  assert.deepEqual(problems, [], lines(problems));
});

test('rows <-> program: every row has its route in the code; every quest-runtime route in the code has a row', () => {
  for (const row of COMMAND_TABLE) {
    const where = evidenceCtx.routeBlock(row.path, row.method);
    if (row.path.includes(':id')) {
      assert.ok(/ownership\\\/commands/.test(sources['ops/ro-stack/dashboard.mjs']), `ROW_ORPHAN:${row.id}`);
      assert.ok(row.match?.action, `ROW_INCOMPLETE:${row.id} the generic route needs the action it carries`);
      continue;
    }
    assert.ok(where, `ROW_ORPHAN:${row.id} ${row.method} ${row.path} has no route in dashboard.mjs / gacha-transaction.mjs`);
  }
  const literals = [...sources['ops/ro-stack/dashboard.mjs'].matchAll(/'(\/api\/(?:quest-runtime|assassin-quest)\/[a-z-]+)'/g)].map(match => match[1]);
  for (const path of new Set(literals))
    assert.ok(COMMAND_TABLE.some(row => row.path === path), `ROW_MISSING:POST ${path} is caught by the quest-runtime pattern but has no row`);
  for (const row of COMMAND_TABLE.filter(entry => entry.entry.dashboardFn))
    assert.ok(functionSource(sources[row.entry.file], row.entry.dashboardFn), `ROW_INCOMPLETE:${row.id} entry ${row.entry.dashboardFn}`);
});

test('rows are wired only through the gate and never still wait in the #276 allowlist', () => {
  assert.deepEqual(checkWiredNotInAllowlist(COMMAND_TABLE, allowlist), []);
  for (const row of COMMAND_TABLE.filter(entry => entry.status === 'wired')) assert.equal(row.entry.gate, true, `ROW_INCOMPLETE:${row.id}`);
});

const registryFile = 'docs/g211/flow-registry.json';
const registryPath = process.env.G211_TT_REGISTRY || fileURLToPath(new URL(`../${registryFile}`, import.meta.url));
test('route registry (#260 P-GUARD): the table and the registry describe the same routes - enabled when the registry is in main', () => {
  if (!existsSync(registryPath)) { console.log('NOTE: docs/g211/flow-registry.json is not in main (#260 pending): ROW_MISSING / ROW_ORPHAN / ROW_FLOW are disabled until it lands'); return; }
  const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
  const failures = checkRegistry(COMMAND_TABLE, registry, { isPlayerCommandRoute });
  assert.deepEqual(failures, [], lines(failures));
});

test('film column (control rulings 2 and DECISIONS "g211-plan-fix 待裁 11 件" no. 2): world_map_teleport, the two hunt entries and service_enter are travel; no other row has a film', () => {
  const film = COMMAND_TABLE.filter(row => row.film === 'travel').map(row => row.id).sort();
  assert.deepEqual(film, ['farm.start', 'hunt.target', 'svc.enter', 'travel.town'], 'ROW_FILM: service_enter that has to move uses stage travel too (entryMode is only window data)');
  for (const row of COMMAND_TABLE) assert.ok(row.film === null || row.film === 'travel', `ROW_FILM:${row.id}`);
});
test('film follow-up column (ruling 1): the player-started supply-then-hunt rows say their later journey is announced by a PHASE/arv delta; nothing else does', () => {
  const follow = COMMAND_TABLE.filter(row => row.filmFollow === 'phase').map(row => row.id).sort();
  assert.deepEqual(follow, ['farm.start', 'hunt.target', 'travel.town'], 'ROW_FILMFOLLOW');
  for (const row of COMMAND_TABLE) assert.ok(row.filmFollow === null || row.filmFollow === 'phase', `ROW_FILMFOLLOW:${row.id}`);
});
test('multi-action F: every row says the F the registry holds for its route when its own F is not that one, and the registry agrees', () => {
  const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
  const stray = COMMAND_TABLE.filter(row => row.registryFlow !== undefined && (row.registryFlow === row.flow));
  assert.deepEqual(stray.map(row => row.id), []);
  const ids = new Set(registry.flows.map(flow => flow.id));
  assert.deepEqual(COMMAND_TABLE.filter(row => !ids.has(row.flow)).map(row => row.id), [], 'ROW_FLOW_UNKNOWN');
  assert.ok(COMMAND_TABLE.some(row => row.registryFlow), 'the 11 rows of the review (F031 F032 F033 F063 F081 F083 F085 F087 F089 F076 F073) carry registryFlow');
  for (const flow of ['F031', 'F032', 'F033', 'F063', 'F081', 'F083', 'F085', 'F087', 'F089', 'F076', 'F073'])
    assert.ok(COMMAND_TABLE.filter(row => row.flow === flow).every(row => row.registryFlow), `${flow} rows name the registry F`);
});
