// G8L-211 TT-W: mutation run of the FRAMEWORK. Each mutant weakens one check in memory (G211_TT_MUTANT, scripts/lib/g211-tt/mutant.mjs;
// no repo file changes) and the TT test files must go red. 0 survivors or the exit code is 1. Then PRODUCT mutants on a clean
// checkout (--product <dir>, restored in finally after each edit): the table loses a row, a row gets the wrong F number, a
// legacy reason loses its evidence. One mutant at a time, --max-old-space-size=2048, external timeout.
// Usage: node scripts/g211-tt/mutants.mjs [--product <dir>] [--only M3] [--from M49] [--json <path>]
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { ensureFreeMemory } from '../lib/resource-wait.mjs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FRAMEWORK_MUTANTS } from '../lib/g211-tt/mutant.mjs';
import { mutationResult } from '../lib/g211-tt/mutation-results.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const arg = name => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
// The reporter's own tests (test-g211-tt-mutations.mjs) do not read G211_TT_MUTANT. They stay in the package suite and run
// once, as the preflight below, instead of once per mutant. --tests overrides the list (the fix5 contract tests only).
const TESTS = arg('--tests') ? arg('--tests').split(',') : ['table', 'routes', 'commands', 'fields', 'reasons', 'ratchet', 'deadlines', 'self'].map(name => `scripts/test-g211-tt-${name}.mjs`);
// Every mutant has a selector. Only a matching non-TODO FAILED event can credit a kill.
// Full node:test names (including parentheses) and the failure's own message are preserved.
const EXPECT = Object.freeze({
  M1: 'A1: the good entry', M2: 'A2: one write', M3: 'A2: one write', M4: 'A2: one write', M5: 'A2: one write',
  M6: 'A3a-d:', M7: 'A3a-d:', M8: 'A3a-d:', M9: 'A3a-d:', M10: 'A3a-d:',
  M11: 'A4 verdict logic:', M12: 'B1: every Native key', M13: 'B2: a pushed key', M14: 'B3: a worst-case',
  M15: 'C1: a player code needs', M16: 'C3: a U4', M17: 'C4: UNCERTAIN / PROGRESS', M18: 'RATCHET: legacy count',
  M19: 'PIN: a hand-edited', M20: 'ROW_INCOMPLETE:', M21: 'A2b:', M22: 'STALE_LEGACY: a legacy reason',
  M23: 'RATCHET_WIRED_IN_ALLOWLIST:', M24: 'ROW_UNTIL_BEFORE_OWNER: a deadline', M25: 'ROW_UNTIL_AFTER_OWNERS: a deadline',
  M26: 'RATCHET_DUE_LATER: a package', M27: 'RATCHET_DUE_LATER: a package', M28: 'A3e: a film starts',
  M29: 'A3e: a film starts', M30: 'A3e: a film starts', M31: 'ROW_MISSING / ROW_ORPHAN / ROW_FLOW:',
  M32: 'multi-action routes:', M33: 'A4 verdict logic:', M34: 'ROW_FILM:', M35: 'registers: a field/code group',
  M36: 'A4_RESULT: a page', M37: 'scan: reads the routes', M38: 'M1: a new route that reaches', M39: 'M1: a stale NOT_COMMAND entry',
  M40: 'M1: NOT_COMMAND is not a way out', M41: 'M1: a stale NOT_COMMAND entry', M42: 'M1 natives (synthetic):',
  M43: 'M1 actions (real code):', M44: 'M1 actions (synthetic):', M45: 'M1 actions (synthetic):',
  M46: 'ROW_FILMFOLLOW:', M47: 'A3e follow-up:', M48: 'A3e follow-up:', M49: 'A3e follow-up:', M50: 'A3e follow-up:',
  M51: 'NOT_COMMAND register (synthetic):', M52: 'A3e follow-up:',
  M53: '盡力而為的提醒: the listed mutation-route forms', M54: 'F2 members: one row', M55: 'delegation:',
  M56: 'M1 (real code): each recognized route', M57: 'reviewedSinks:', M58: 'F4:', M59: 'F7:',
  M60: '盡力而為的提醒: the listed mutation-route forms', M61: '盡力而為的提醒: the listed mutation-route forms',
  M62: '盡力而為的提醒: the listed mutation-route forms', M63: '盡力而為的提醒: the listed unreadable shapes',
  M64: 'F2 members: a regex group', M65: 'F2 members: a prefix group is read', M66: 'M1 (real code): each recognized route',
  M67: '盡力而為的提醒: the listed mutation-route forms', M68: '盡力而為的提醒: the listed mutation-route forms',
  M69: '盡力而為的提醒: the listed unreadable shapes', M70: 'delegation:', M72: 'F2 members: a group entry',
  M73: 'F2 members: a group entry', M74: 'reviewedSinks:', M75: 'F2 members: a prefix group that dispatches',
  P1: 'ROW_MISSING:', P2: 'ROW_FLOW:', P3: 'STALE_LEGACY:W', P4: 'table: every legacy row `until`',
  P5: 'film column (', P6: 'route registry (', P7: 'ROW_UNTIL_BEFORE_OWNER:', P8: 'ROW_UNTIL_AFTER_OWNERS:',
  P9: 'ROW_MISSING:POST /api/skill-boost', P10: 'ROUTE_UNCLASSIFIED:POST /api/hello', P11: 'ROW_ACTION_UNKNOWN:',
  P12: 'ROW_NATIVE_UNKNOWN:', P13: 'ROW_NATIVE_UNKNOWN:', P14: 'ROW_ACTION_UNCOVERED:', P15: 'film column (',
  P16: 'film follow-up column', P17: 'ROUTE_UNCLASSIFIED:POST /api/preferences', P18: 'ROW_UNTIL_BEFORE_OWNER:',
  P19: 'STALE_LEGACY:Q',
});
for (const id of Object.keys(FRAMEWORK_MUTANTS)) if (!EXPECT[id]) throw new Error(`missing mutation selector: ${id}`);

function run(cwd, env, label, expected = EXPECT[label]) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Taipei', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  const floor = hour >= 18 ? 6.4 : 3;
  ensureFreeMemory(floor * 2 ** 30);
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-concurrency=1', '--test-timeout=120000',
    `--test-reporter=${new URL('../lib/g211-tt/mutation-results.mjs', import.meta.url).href}`, ...TESTS],
    { cwd, env: { ...process.env, ...env, NODE_OPTIONS: '--max-old-space-size=2048' }, encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
  const evidence = mutationResult(result, expected);
  const prefixes = [...new Set(evidence.matched.flatMap(failure => [...failure.message.matchAll(/\b((?:ROW|ROUTE|DELEGATION|NOT_COMMAND|A[1-4][BE]?|B[1-3]|C[1-4]|RATCHET|PIN|STALE_LEGACY|LEGACY_EXPIRED|ENTRY_MISSING|FIXTURE_ERROR)[A-Z0-9_]*):/g)].map(match => match[1])))];
  return { label, ...evidence, status: result.status, signal: result.signal, prefixes, stderr: result.stderr };
}

const only = arg('--only');
const results = [];
function save(completed = false) {
  const controls = results.filter(entry => entry.id === 'P0' || entry.id === 'F0').length;
  if (arg('--json')) writeFileSync(arg('--json'), JSON.stringify({ completed, results, total: results.length, mutants: results.length - controls, controls, survivors: results.filter(entry => !entry.killed).length }, null, 2) + '\n');
}
function record(entry) {
  results.push(entry);
  const verdict = entry.id === 'P0' || entry.id === 'F0' ? (entry.green ? 'CONTROL_GREEN' : 'CONTROL_FAILED') : (entry.killed ? 'KILLED' : 'SURVIVED');
  console.log(`${entry.id} | ${verdict} | ${entry.matched.map(failure => failure.name).join(' ; ')} | ${entry.prefixes.join(',')} | ${entry.what}${entry.note && entry.id !== 'P0' && entry.id !== 'F0' ? ` | ${entry.note}` : ''}`);
  save();
}
console.log('id | verdict | credited failing tests | prefixes');
// A failure is only evidence of a kill when the same suite is green with nothing mutated. The product block's own P0
// still runs later, against the product checkout; this one guards the framework loop (review mutants.mjs:78).
// The reporter self-test runs once here and is never part of the per-mutant suite (review mutants.mjs:15).
const ids = Object.keys(FRAMEWORK_MUTANTS);
const from = arg('--from');
if (from && !ids.includes(from)) throw new Error(`--from ${from} is not a framework mutant`);
const selected = ids.filter(id => (!only || only === id) && (!from || ids.indexOf(id) >= ids.indexOf(from)));
const wantsProduct = arg('--product') && (!only || only === 'P');
if (!selected.length && !wantsProduct) {
  console.error(`ZERO_MUTANTS: selection '${only ?? ''}' matches no mutant`);
  save(false); process.exit(1);
}
const preflightFiles = arg('--preflight') ? arg('--preflight').split(',') : ['scripts/test-g211-tt-mutations.mjs'];
if (preflightFiles.length) {
  const previous = TESTS.splice(0, TESTS.length, ...preflightFiles);
  const preflight = run(root, {}, 'reporter-preflight', 'mutation attribution:');
  TESTS.splice(0, TESTS.length, ...previous);
  if (!preflight.green) { console.error('CONTROL_RED: the reporter self-test is not green; no mutant was run'); save(false); process.exit(1); }
}
const control = run(root, {}, 'framework-control');
if (!control.green) {
  console.error(`CONTROL_RED: the unmutated suite is not green (${control.failed.join(' ; ')}); no mutant was credited`);
  save(false); process.exit(1);
}
record({ id: 'F0', what: 'unmutated framework suite must be green before any kill is credited', ...control, killed: control.green });
for (const id of selected) {
  const what = FRAMEWORK_MUTANTS[id];
  const outcome = run(root, { G211_TT_MUTANT: id }, id);
  record({ id, what, ...outcome });
}

if (arg('--product') && (!only || only === 'P')) {
  const dir = arg('--product');
  const fileOf = rel => join(dir, rel);
  const TABLE = 'ops/ro-stack/command-table.mjs';
  const scratch = join(root, '.g211-tt-tmp');
  mkdirSync(scratch, { recursive: true });
  const tmp = mkdtempSync(join(scratch, 'product-'));
  try {
    const table = (await import(new URL('../../ops/ro-stack/command-table.mjs', import.meta.url))).COMMAND_TABLE;
    // the REAL #260 registry (docs/g211/flow-registry.json, in main) and a synthetic #276 allowlist (route[...] for every waits-native row; #276 is not in main)
    writeFileSync(join(tmp, 'allowlist.json'), JSON.stringify({ entries: table.filter(row => (row.legacy ?? []).includes('waits-native')).map(row => ({ site: `dashboard.mjs::dispatch>route[${row.path}]::call:x` })) }));
    const env = { G211_TT_ALLOWLIST: join(tmp, 'allowlist.json') };
    // rel = the repo file the mutant edits (default the command table); the file is always restored
    const mutate = (label, what, edit, expect, extraEnv = {}, rel = TABLE, same = false, must = '') => {
      const file = fileOf(rel), original = readFileSync(file, 'utf8'), edited = edit(original);
      if (!same && edited === original) throw new Error(`${label}: the edit did not apply to ${rel}`);
      const expected = must || EXPECT[label];
      if (!expected) throw new Error(`missing mutation selector: ${label}`);
      let result;
      try {
        writeFileSync(file, edited);
        result = run(dir, { ...env, ...extraEnv }, label, expected);
      } finally { writeFileSync(file, original); }
      record({ id: label, what, ...result, expect });
    };
    const baseline = run(dir, env, 'baseline-with-real-registry');
    record({ id: 'P0', what: 'unmutated table with the real registry + synthetic allowlist must be GREEN', ...baseline, killed: baseline.green, expect: 'green' });
    mutate('P1', 'the table loses a row (job.first)', text => text.split('\n').filter(line => !line.includes("row('job.first'")).join('\n'), 'ROW_MISSING / Q1 set test');
    mutate('P2', 'a row gets the wrong F number (stat.allocate F040 -> F999)', text => text.replace("'allocate_stat_point', 'F040'", "'allocate_stat_point', 'F999'"), 'ROW_FLOW');
    mutate('P3', 'a legacy reason stays after its evidence is gone (the allowlist loses item.use, a waits-native row)', text => text, 'STALE_LEGACY:W',
      { G211_TT_ALLOWLIST: (() => { const path = join(tmp, 'allowlist-minus.json'); writeFileSync(path, JSON.stringify({ entries: table.filter(row => (row.legacy ?? []).includes('waits-native') && row.id !== 'item.use').map(row => ({ site: `dashboard.mjs::dispatch>route[${row.path}]::call:x` })) })); return path; })() }, TABLE, true);
    // fix1 (audit Top10 #1, ruling 2, review m1): deadline, film and multi-action F
    mutate('P4', 'a hunt row goes back to the deadlock date (hunt.target until 11-06 -> 11-03, before W-GATE)', text => text.replace("'F102', 'W-HUNT', '11-06'", "'F102', 'W-HUNT', '11-03'"), 'ROW_UNTIL_BEFORE_OWNER');
    mutate('P5', 'the hunt rows lose their film (film travel -> null)', text => text.replace("const HUNT = { film: 'travel', filmFollow: 'phase' };", "const HUNT = { film: null, filmFollow: null };"), 'film column test');
    mutate('P6', 'item.equip forgets the F the registry holds (registryFlow removed)', text => text.replace("'F031', 'J1', '11-17', [G, N], { cells: ['inv', 'equip', 'derivedStats'], registryFlow: 'F030' }", "'F031', 'J1', '11-17', [G, N], { cells: ['inv', 'equip', 'derivedStats'] }"), 'ROW_FLOW');
    mutate('P7', 'the hunt rows name a later pack for their reads-world override (W-HUNT 11-03 -> N-PREFIX 11-12; dropping the override is equivalent now: farm.start also carries not-gated, W-GATE 11-06)', text => text.replace("reasonOwner: { 'reads-world': 'W-HUNT' }", "reasonOwner: { 'reads-world': 'N-PREFIX' }"), 'ROW_UNTIL_BEFORE_OWNER');
    mutate('P8', 'W-GATE is due a day earlier but the rows keep 11-06 (slack)', text => text.replace("'W-GATE': '2026-11-06'", "'W-GATE': '2026-11-05'"), 'ROW_UNTIL_AFTER_OWNERS');
    // fix2 (review M1 / M2): the program's routes, Native action names, the film columns
    const ROUTE_TABLE = 'ops/ro-stack/route-table.mjs', DASH = 'ops/ro-stack/dashboard.mjs', NL = '\n';
    const SKILL_POINT = "    if (url.pathname === '/api/skill-point' && request.method === 'POST') {";
    mutate('P9', 'review E3: a new route POST /api/skill-boost queues a Native command and has no row', text => text.replace(SKILL_POINT, `${NL}    if (url.pathname === '/api/skill-boost' && request.method === 'POST') return json(response, 202, await queueServerAgentSkillPoint(account, 1, await requestBody(request)));${NL}${SKILL_POINT}`), 'ROW_MISSING', {}, DASH);
    mutate('P10', 'a new route that queues nothing and nobody classified', text => text.replace(SKILL_POINT, `${NL}    if (url.pathname === '/api/hello' && request.method === 'POST') return json(response, 200, { ok: true });${NL}${SKILL_POINT}`), 'ROUTE_UNCLASSIFIED', {}, DASH);
    mutate('P11', 'review E5a: svc.transport match.action typed service_teleport', text => text.replace("{ action: 'service_transport' }, 'native', 'service_transport'", "{ action: 'service_teleport' }, 'native', 'service_transport'"), 'ROW_ACTION_UNKNOWN');
    mutate('P12', 'stat.allocate Native action typed allocate_stat_pointt', text => text.replace("'native', 'allocate_stat_point', 'F040'", "'native', 'allocate_stat_pointt', 'F040'"), 'ROW_NATIVE_UNKNOWN');
    mutate('P13', 'social.chat goes back to the action Native does not have (social_chat)', text => text.replace("'native', CHAT, 'F061'", "'native', 'social_chat', 'F061'"), 'ROW_NATIVE_UNKNOWN');
    mutate('P14', 'the browser can send a 5th item action (discard) and no row carries it', text => text.replace("allowed = new Set(['use', 'equip', 'unequip', 'card'])", "allowed = new Set(['use', 'equip', 'unequip', 'card', 'discard'])"), 'ROW_ACTION_UNCOVERED', {}, DASH);
    mutate('P15', 'service_enter loses its travel film', text => text.replace("[G, N], { routeSet: false, film: 'travel' }),", "[G, N], { routeSet: false }),"), 'film column test');
    mutate('P16', 'the hunt rows lose the follow-up carrier (filmFollow phase -> null)', text => text.replace("film: 'travel', filmFollow: 'phase' };", "film: 'travel' };"), 'film follow-up test');
    mutate('P17', 'an entry is deleted from NOT_COMMAND_ROUTES (POST /api/preferences)', text => text.split(NL).filter(line => !line.includes("route('POST /api/preferences'")).join(NL), 'ROUTE_UNCLASSIFIED', {}, ROUTE_TABLE);
    mutate('P18', 'a queues:true debt gets a deadline before W-GATE', text => text.replace("until: '2026-11-06' };", "until: '2026-11-05' };"), 'ROW_UNTIL_BEFORE_OWNER', {}, ROUTE_TABLE);
    // fix3 (Opus R1, sol F1/F2): every way of writing a new route / member / delegation, and the registers - each must go red with ITS OWN message (the last argument)
    const QUEUE = 'await queueServerAgentSkillPoint(account, 1, await requestBody(request))';
    const newRoute = lines => text => text.replace(SKILL_POINT, `${NL}${lines.join(NL)}${NL}${SKILL_POINT}`);
    const REGISTERS = 'scripts/g211-tt/registers.mjs';
    mutate('P20', 'new route with `!== \'POST\'` in the body (the admin agent style), queues, no row', newRoute(["    if (url.pathname === '/api/pet-feed') {", "      if (request.method !== 'POST') return json(response, 405, {});", `      return json(response, 202, ${QUEUE});`, '    }']), 'ROW_MISSING', {}, DASH, false, 'ROW_MISSING:POST /api/pet-feed');
    mutate('P21', 'new route with double-quoted `=== "POST"`', newRoute([`    if (url.pathname === "/api/pet-feed" && request.method === "POST") return json(response, 202, ${QUEUE});`]), 'ROW_MISSING', {}, DASH, false, 'ROW_MISSING:POST /api/pet-feed');
    mutate('P22', 'new PUT route written as `!== \'PUT\'`', newRoute(["    if (url.pathname === '/api/pet-feed') {", "      if (request.method !== 'PUT') return json(response, 405, {});", `      return json(response, 202, ${QUEUE});`, '    }']), 'ROW_MISSING', {}, DASH, false, 'ROW_MISSING:PUT /api/pet-feed');
    mutate('P23', 'new route with no method test (ANY), queues', newRoute([`    if (url.pathname === '/api/pet-feed') return json(response, 202, ${QUEUE});`]), 'ROW_MISSING', {}, DASH, false, 'ROW_MISSING:ANY /api/pet-feed');
    mutate('P24', 'new DELETE route, queues', newRoute([`    if (url.pathname === '/api/pet-feed' && request.method === 'DELETE') return json(response, 202, ${QUEUE});`]), 'ROW_MISSING', {}, DASH, false, 'ROW_MISSING:DELETE /api/pet-feed');
    mutate('P25', 'a new member in a prefix group whose other member has a row', newRoute(["    if (url.pathname.startsWith('/api/eden/')) {", `      if (url.pathname === '/api/eden/enroll' && request.method === 'POST') return json(response, 202, ${QUEUE});`, `      if (url.pathname === '/api/eden/new-thing' && request.method === 'POST') return json(response, 202, ${QUEUE});`, '    }']), 'ROW_MISSING', {}, DASH, false, 'ROW_MISSING:POST /api/eden/new-thing');
    mutate('P26', 'a route path held in a variable (unreadable), method in the body, queues', newRoute(["    if (url.pathname === NEW_ROUTE_PATH) {", "      if (request.method !== 'POST') return json(response, 405, {});", `      return json(response, 202, ${QUEUE});`, '    }']), 'ROUTE_UNPARSED', {}, DASH, false, 'ROUTE_UNPARSED:');
    mutate('P27', 'a new delegation to a handler module nobody registered', newRoute(['    if (await handleNewRoutes(url, request, response)) return;']), 'DELEGATION_UNREGISTERED', {}, DASH, false, 'DELEGATION_UNREGISTERED:handleNewRoutes');
    mutate('P28', 'gacha handler: a `!== \'POST\'` route that queues, no row', text => text.replace('  const gachaCommandMatch = url.pathname.match(', ["  if (url.pathname === '/api/gacha/free') {", "    if (request.method !== 'POST') return false;", "    json(response, 202, await submitGachaRoute(account, 'service_gacha_draw', await requestBody(request), queueOwnershipCommand));", '    return true;', '  }', '  const gachaCommandMatch = url.pathname.match('].join(NL)), 'ROW_MISSING', {}, 'ops/ro-stack/gacha-transaction.mjs', false, 'ROW_MISSING:POST /api/gacha/free');
    mutate('P29', 'the admin agent route (claim / farm) loses its NOT_COMMAND entry', text => text.split(NL).filter(line => !line.includes('agent\\/(autonomy|farm)')).join(NL), 'ROW_MISSING', {}, ROUTE_TABLE, false, 'ROW_MISSING:POST /api/admin/characters/:id/agent/autonomy');
    mutate('P30', 'ANY /api/state loses its NOT_COMMAND entry', text => text.split(NL).filter(line => !line.includes("route('ANY /api/state'")).join(NL), 'ROW_MISSING', {}, ROUTE_TABLE, false, 'ROW_MISSING:ANY /api/state');
    mutate('P31', 'the voice delegation loses its registration', text => text.split(NL).filter(line => !line.includes("delegate('voiceMessages.handle'")).join(NL), 'DELEGATION_UNREGISTERED', {}, REGISTERS, false, 'DELEGATION_UNREGISTERED:voiceMessages.handle');
    mutate('P32', 'a new member in the NOT_COMMAND prefix group /api/auction/', text => text.replace("'/api/auction/mail/text': 'sendText' }", "'/api/auction/mail/text': 'sendText', '/api/auction/bid': 'sendText' }"), 'ROUTE_MEMBER_UNLISTED', {}, DASH, false, 'ROUTE_MEMBER_UNLISTED:POST /api/auction/bid');
    mutate('P33', '/api/internal/health keeps a reviewedSinks name it no longer reaches (the retired quest dispatch bridge)', text => text.replace("'loopback-only service/runtime health read')", "'loopback-only service/runtime health read', { reviewedSinks: ['questRuntimeDispatchBridge'] })"), 'NOT_COMMAND_REVIEWED_STALE', {}, ROUTE_TABLE, false, 'NOT_COMMAND_REVIEWED_STALE:ANY /api/internal/health');
    mutate('P34', 'a sink name nobody reviewed appears in a NOT_COMMAND route (/api/internal/health also calls queueServerAgentSkillPoint)', text => text.replace("    if (url.pathname === '/api/internal/health') {", "    if (url.pathname === '/api/internal/health') {\n      void queueServerAgentSkillPoint;"), 'NOT_COMMAND_QUEUES', {}, DASH, false, 'NOT_COMMAND_QUEUES:ANY /api/internal/health');
    mutate('P19', 'POST /api/preferences is declared a queues:true debt although it queues nothing',text => text.replace("'display preferences; changes no game state')", "'display preferences; changes no game state', { queues: true, owner: 'W-GATE', until: '2026-11-06' })"), 'STALE_LEGACY:Q', {}, ROUTE_TABLE);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

const controls = results.filter(entry => entry.id === 'P0' || entry.id === 'F0').length;
const mutantsRun = results.length - controls;
const survivors = results.filter(entry => entry.id !== 'F0' && entry.id !== 'P0' && !entry.killed);
const failedControls = results.filter(entry => (entry.id === 'F0' || entry.id === 'P0') && !entry.green);
save(failedControls.length ? false : true);
console.log(`\n${mutantsRun} mutants + ${controls} controls, ${survivors.length} survivors / ${failedControls.length} failed controls`);
process.exit(survivors.length || failedControls.length ? 1 : 0);
