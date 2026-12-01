// G8L-211 N-RESULT: the C2 evidence and the film column measured against the pinned Native result-sites.json.
// C2 (Native pushes a frame for every terminal state): every terminal writer Native lists (command-actions.json terminalSites and each
// action's terminalWriters) is an exit call site in result-sites sites[] (the exit pushes the frame) or a writers[] entry with a notifier.
// A writer without a notifier is a gap; Native must mark it legacy and the c2-terminal-push group exists exactly while a gap exists.
// On the current pin C2 is decided only by writers[]; sites[] protects only hunt_admit through the film check, not the other 35 sites.
// Film: sites[].stage is the proof of a travel exit; actions[].stages is a call-graph approximation (approx:true) and is never used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import actions from '../docs/g211/native-contract/command-actions.json' with { type: 'json' };
import results from '../docs/g211/native-contract/result-sites.json' with { type: 'json' };
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';
import { CODE_GROUPS } from './g211-tt/registers.mjs';

const pinned = () => ({ actions, results });

// Web action -> the Native exit call sites (sites[].source) that carry its travel stage. Native's actions[].stages is empty for
// start_farm/service_enter and approximate for the rest, so the page side names the exits itself. A wired film row needs an entry
// here; a legacy film row without one is that row's debt (it has an owner and a deadline in the command table).
export const FILM_EXITS = Object.freeze({
  hunt: Object.freeze(['src/map/persistent_agent_store_journey.cpp::persistent_agent_state_hunt_admit']),
});

export function checkC2({ actions, results }, groups = CODE_GROUPS) {
  const failures = [];
  const exitSources = new Set(results.sites.filter(site => results.exits.includes(site.exit)).map(site => site.source));
  const writers = new Map(results.writers.map(writer => [writer.source, writer]));
  const terminal = new Set(actions.terminalSites.map(site => site.source));
  for (const entry of Object.values(actions.actions)) for (const source of entry.terminalWriters ?? []) terminal.add(source);
  const gaps = [];
  for (const source of [...terminal].sort((a, b) => a.localeCompare(b))) {
    if (exitSources.has(source)) continue;
    const writer = writers.get(source);
    if (!writer) { failures.push(`C2_NO_RESULT_SITE:${source} writes a terminal state but is neither an exit site nor a writer in result-sites.json`); continue; }
    if (writer.notifiers.length > 0) continue;
    if (!writer.legacy) failures.push(`C2_NO_FRAME:${source} writes a terminal state with no notifier and no Native legacy entry`);
    else gaps.push(writer);
  }
  const group = groups.find(entry => entry.scope === 'c2-terminal-push');
  if (gaps.length > 0 && !group) failures.push(`C2_NO_FRAME:${gaps.map(gap => gap.source).join(',')} push no frame but c2-terminal-push is not registered`);
  if (gaps.length === 0 && group) failures.push('STALE_LEGACY:codes:c2-terminal-push every Native terminal writer pushes a frame now: delete the group');
  for (const gap of gaps) if (group && gap.legacy.owner !== group.owner)
    failures.push(`C2_OWNER:${gap.source} Native owner ${gap.legacy.owner} is not the c2-terminal-push owner ${group.owner}`);
  return { failures, gaps: gaps.map(gap => gap.source) };
}

export function checkFilm({ results }, table = COMMAND_TABLE, filmExits = FILM_EXITS) {
  const failures = [];
  const travel = new Set(results.sites.filter(site => site.stage === 'travel').map(site => site.source));
  const filmActions = new Set(table.filter(row => row.film === 'travel').map(row => row.native));
  for (const [action, sources] of Object.entries(filmExits)) {
    if (!filmActions.has(action)) failures.push(`FILM_EXIT_ORPHAN:${action} has no film:'travel' row`);
    for (const source of sources) if (!travel.has(source)) failures.push(`FILM_NO_STAGE:${action} ${source} is not a result site with stage 'travel'`);
  }
  for (const row of table) if (row.film === 'travel' && row.status === 'wired' && !Object.hasOwn(filmExits, row.native))
    failures.push(`FILM_UNPROVEN:${row.id} is wired with film travel but no Native exit with stage 'travel' is named for ${row.native}`);
  return failures;
}

const clone = value => JSON.parse(JSON.stringify(value));

test('hunt resultFrame=true iff farm.start has no N reason', () => {
  const farm = COMMAND_TABLE.find(row => row.id === 'farm.start');
  assert.ok(farm, 'farm.start must remain in the command table');
  assert.equal(farm.native, 'hunt');
  assert.equal(actions.actions.hunt.resultFrame === true, !farm.legacy.includes('no-native-result'),
    'HUNT_RESULT_FRAME: hunt resultFrame=true iff farm.start has no N reason');
});

test('hunt mutants: lost resultFrame or a stale N reason are red in both directions', { timeout: 30000 }, () => {
  const mutants = [
    { name: 'resultFrame true -> false', target: '/docs/g211/native-contract/command-actions.json',
      change: `const data = JSON.parse(String(result.source));
        if (data.actions.hunt.resultFrame !== true) throw Error('MUTATION_ANCHOR');
        data.actions.hunt.resultFrame = false;
        return {...result, source: JSON.stringify(data)};` },
    { name: 'farm.start N restored while resultFrame=true', target: '/ops/ro-stack/command-table.mjs',
      change: `const source = String(result.source);
        const from = "'farm.start', 'POST', '/api/automation', { action: 'start' }, 'native', 'hunt', 'F110', 'W-HUNT', '2027-01-31', [W, R, G]";
        if (source.split(from).length !== 2) throw Error('MUTATION_ANCHOR');
        return {...result, source: source.replace(from, from.slice(0, -1) + ', N]')};` },
  ];
  for (const mutant of mutants) {
    const hook = `import {registerHooks} from 'node:module';
      registerHooks({load(url, context, next) { const result = next(url, context);
        if (url.endsWith(${JSON.stringify(mutant.target)})) { ${mutant.change} }
        return result;
      }});`;
    const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--import',
      `data:text/javascript,${encodeURIComponent(hook)}`, '--test', '--test-timeout=10000',
      '--test-name-pattern=^hunt resultFrame=true iff', fileURLToPath(import.meta.url)],
    { encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT')) });
    const output = child.stdout + child.stderr;
    assert.ifError(child.error);
    assert.equal(child.status, 1, `${mutant.name}: ${output}`);
    assert.match(output, /HUNT_RESULT_FRAME:/, `${mutant.name} must fail the semantic assertion, not a pin hash check`);
    assert.doesNotMatch(output, /MUTATION_ANCHOR/);
    console.log(`KILLED ${mutant.name}: rc=${child.status} HUNT_RESULT_FRAME`);
  }
});

test('C2: every Native terminal writer is a result site or notifies; c2-terminal-push exists exactly while a writer pushes no frame', () => {
  const { failures, gaps } = checkC2(pinned());
  assert.deepEqual(failures, [], failures.join('\n'));
  console.log(`C2 gaps (Native legacy writers with no frame): ${gaps.join(', ') || 'none'}`);
});

test('film: every named travel exit is a sites[] entry with stage travel; a wired film row needs one', () => {
  const failures = checkFilm(pinned());
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('C2 mutants: a deleted result site, a lost notifier, a lost legacy entry or a fixed gap with the group kept are red', () => {
  const base = pinned();
  const site = base.actions.terminalSites.find(entry => base.results.writers.find(writer => writer.source === entry.source)?.notifiers.length);
  const lostSite = clone(base); lostSite.results.writers = lostSite.results.writers.filter(writer => writer.source !== site.source);
  assert.ok(checkC2(lostSite).failures.some(line => line.startsWith(`C2_NO_RESULT_SITE:${site.source}`)), 'delete a writer');
  const silent = clone(base); silent.results.writers.find(writer => writer.source === site.source).notifiers = [];
  assert.ok(checkC2(silent).failures.some(line => line.startsWith(`C2_NO_FRAME:${site.source}`)), 'drop a notifier');
  const exitWriter = 'src/map/persistent_agent_store_journey.cpp::persistent_agent_state_hunt_admit';
  const noExit = clone(base); noExit.actions.actions.hunt.terminalWriters = [exitWriter];
  assert.deepEqual(checkC2(noExit).failures, [], 'an exit call site is a result site');
  noExit.results.sites = noExit.results.sites.filter(entry => entry.source !== exitWriter);
  assert.ok(checkC2(noExit).failures.some(line => line.startsWith(`C2_NO_RESULT_SITE:${exitWriter}`)), 'delete an exit site');
  for (const writer of base.results.writers.filter(entry => entry.legacy)) {
    const unregistered = clone(base); delete unregistered.results.writers.find(entry => entry.source === writer.source).legacy;
    assert.ok(checkC2(unregistered).failures.some(line => line.startsWith(`C2_NO_FRAME:${writer.source}`)), 'drop the Native legacy entry');
    const fixed = clone(base); fixed.results.writers.find(entry => entry.source === writer.source).notifiers = ['pa_wake::notify_result'];
    if (checkC2(fixed).gaps.length === 0) assert.ok(checkC2(fixed).failures.some(line => line.startsWith('STALE_LEGACY:codes:c2-terminal-push')), 'fixed gap, group kept');
  }
  if (checkC2(base).gaps.length > 0) assert.ok(checkC2(base, []).failures.some(line => line.startsWith('C2_NO_FRAME:')), 'gap without the group');
});

test('film mutants: a deleted travel site, a changed stage, actions[].stages as proof or a wired row without an exit are red', () => {
  const base = pinned();
  const source = FILM_EXITS.hunt[0];
  const deleted = clone(base); deleted.results.sites = deleted.results.sites.filter(site => site.source !== source);
  assert.ok(checkFilm(deleted).some(line => line.startsWith('FILM_NO_STAGE:hunt')), 'delete the site');
  const restaged = clone(base); for (const site of restaged.results.sites) if (site.source === source) site.stage = null;
  assert.ok(checkFilm(restaged).some(line => line.startsWith('FILM_NO_STAGE:hunt')), 'stage travel -> null');
  restaged.results.actions.hunt.stages = ['travel'];
  assert.ok(checkFilm(restaged).some(line => line.startsWith('FILM_NO_STAGE:hunt')), 'actions[].stages is not proof');
  const wired = COMMAND_TABLE.map(row => (row.native === 'service_enter' && row.film === 'travel' ? { ...row, status: 'wired' } : row));
  assert.ok(checkFilm(base, wired).some(line => line.startsWith('FILM_UNPROVEN:svc.enter')), 'wired service_enter without an exit');
  assert.ok(checkFilm(base, COMMAND_TABLE, { ...FILM_EXITS, stop: [source] }).some(line => line.startsWith('FILM_EXIT_ORPHAN:stop')), 'orphan mapping');
});
