// G8L-211 TT-W: mutation run of the FRAMEWORK. Each mutant weakens one check in memory (G211_TT_MUTANT, scripts/lib/g211-tt/mutant.mjs;
// no repo file changes) and the TT test files must go red. 0 survivors or the exit code is 1. Then 3 PRODUCT mutants on a throwaway
// checkout (--product <dir>, a clean worktree of the commit under test): the table loses a row, a row gets the wrong F number, a
// legacy reason loses its evidence. One mutant at a time, --max-old-space-size=2048, external timeout.
// Usage: node scripts/g211-tt/mutants.mjs [--product <dir>] [--only M3]
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FRAMEWORK_MUTANTS } from '../lib/g211-tt/mutant.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const TESTS = ['table', 'routes', 'commands', 'fields', 'reasons', 'ratchet', 'deadlines', 'self'].map(name => `scripts/test-g211-tt-${name}.mjs`);
// fix3: for the mutants below a kill only counts when a test of the NAMED area went red ("killed by something unrelated" is a false positive:
// the first fix2 run counted any non-zero exit). Value = a substring of a failing test title.
const EXPECT = Object.freeze({
  M52: 'A3e follow-up', M53: '盡力而為的提醒: the listed mutation-route forms', M54: 'F2 members', M55: 'delegation:', M56: 'ANY prefix:/api/social/', M57: 'reviewedSinks',
  M58: 'F4:', M59: 'F7:', M60: '盡力而為的提醒: the listed mutation-route forms', M61: '盡力而為的提醒: the listed mutation-route forms', M62: '盡力而為的提醒: the listed mutation-route forms', M63: '盡力而為的提醒: the listed unreadable shapes',
  M64: 'F2 members: a regex group', M65: 'F2 members: a prefix group', M66: 'ROUTE_UNCLASSIFIED:ANY', M67: '盡力而為的提醒: the listed mutation-route forms', M68: '盡力而為的提醒: the listed mutation-route forms',
  M69: '盡力而為的提醒: the listed unreadable shapes', M70: 'delegation:', M72: 'F2 members: a group entry', M73: 'F2 members: a group entry', M74: 'reviewedSinks', M75: 'F2 members: a prefix group that dispatches',
});
const arg = name => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);

function run(cwd, env, label) {
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-concurrency=1', '--test-timeout=120000', ...TESTS],
    { cwd, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
  const out = `${result.stdout}\n${result.stderr}`;
  const verdict = out.includes('✖ failing tests:') ? out.slice(out.indexOf('✖ failing tests:')) : out;
  const failed = [...out.matchAll(/^✖ (.+?) \(/gm)].map(match => match[1]).filter(name => !name.endsWith('.mjs'));
  const prefixes = [...new Set([...verdict.matchAll(/^\s*((?:ROW|ROUTE|DELEGATION|NOT_COMMAND|A[1-4][BE]?|B[1-3]|C[1-4]|RATCHET|PIN|STALE_LEGACY|LEGACY_EXPIRED|ENTRY_MISSING|FIXTURE_ERROR)[A-Z0-9_]*):/gm)].map(match => match[1]))];
  return { label, killed: result.status !== 0, status: result.status, failed, prefixes: prefixes.slice(0, 6), signal: result.signal, output: out };
}

const only = arg('--only');
const results = [];
for (const [id, what] of Object.entries(FRAMEWORK_MUTANTS)) {
  if (only && only !== id) continue; // --only P = the product mutants only
  const outcome = run(root, { G211_TT_MUTANT: id }, id);
  if (EXPECT[id] && outcome.killed && !outcome.failed.some(name => name.includes(EXPECT[id])) && !outcome.output.includes(EXPECT[id])) { outcome.killed = false; outcome.note = `died of something else: neither a failing test title nor the output contains "${EXPECT[id]}"`; }
  results.push({ id, what, ...outcome });
}

if (arg('--product') && (!only || only === 'P')) {
  const dir = arg('--product');
  const fileOf = rel => join(dir, rel);
  const TABLE = 'ops/ro-stack/command-table.mjs';
  const tmp = mkdtempSync(join(tmpdir(), 'g211-tt-product-'));
  const table = (await import(new URL('../../ops/ro-stack/command-table.mjs', import.meta.url))).COMMAND_TABLE;
  // the REAL #260 registry (docs/g211/flow-registry.json, in main) and a synthetic #276 allowlist (route[...] for every waits-native row; #276 is not in main)
  writeFileSync(join(tmp, 'allowlist.json'), JSON.stringify({ entries: table.filter(row => row.legacy.includes('waits-native')).map(row => ({ site: `dashboard.mjs::dispatch>route[${row.path}]::call:x` })) }));
  const env = { G211_TT_ALLOWLIST: join(tmp, 'allowlist.json') };
  // rel = the repo file the mutant edits (default the command table); the file is always restored
  const mutate = (label, what, edit, expect, extraEnv = {}, rel = TABLE, same = false, must = '') => {
    const file = fileOf(rel), original = readFileSync(file, 'utf8'), edited = edit(original);
    if (!same && edited === original) throw new Error(`${label}: the edit did not apply to ${rel}`);
    writeFileSync(file, edited);
    const result = run(dir, { ...env, ...extraEnv }, label);
    writeFileSync(file, original);
    if (must && result.killed && !result.output.includes(must)) { result.killed = false; result.note = `died of something else: the output does not contain "${must}"`; }
    results.push({ id: label, what, ...result, expect });
  };
  const baseline = run(dir, env, 'baseline-with-real-registry');
  results.push({ id: 'P0', what: 'unmutated table with the real registry + synthetic allowlist must be GREEN', ...baseline, killed: !baseline.killed, expect: 'green' });
  mutate('P1', 'the table loses a row (quest.dispatch)', text => text.split('\n').filter(line => !line.includes("row('quest.dispatch'")).join('\n'), 'ROW_MISSING / Q1 set test');
  mutate('P2', 'a row gets the wrong F number (stat.allocate F040 -> F999)', text => text.replace("'allocate_stat_point', 'F040'", "'allocate_stat_point', 'F999'"), 'ROW_FLOW');
  mutate('P3', 'a legacy reason stays after its evidence is gone (the allowlist loses stat.allocate)', text => text, 'STALE_LEGACY:W',
    { G211_TT_ALLOWLIST: (() => { const path = join(tmp, 'allowlist-minus.json'); writeFileSync(path, JSON.stringify({ entries: table.filter(row => row.legacy.includes('waits-native') && row.id !== 'stat.allocate').map(row => ({ site: `dashboard.mjs::dispatch>route[${row.path}]::call:x` })) })); return path; })() }, TABLE, true);
  // fix1 (audit Top10 #1, ruling 2, review m1): deadline, film and multi-action F
  mutate('P4', 'a hunt row goes back to the deadlock date (hunt.target until 11-06 -> 11-03, before W-GATE)', text => text.replace("'F102', 'W-HUNT', '11-06'", "'F102', 'W-HUNT', '11-03'"), 'ROW_UNTIL_BEFORE_OWNER');
  mutate('P5', 'the hunt rows lose their film (film travel -> null)', text => text.replace("why: HUNT_WHY, film: 'travel', filmFollow: 'phase' }", "why: HUNT_WHY, film: null, filmFollow: null }"), 'film column test');
  mutate('P6', 'item.equip forgets the F the registry holds (registryFlow removed)', text => text.replace("'F031', 'J1', '11-17', [G, N], { cells: ['inv', 'equip', 'derivedStats'], registryFlow: 'F030' }", "'F031', 'J1', '11-17', [G, N], { cells: ['inv', 'equip', 'derivedStats'] }"), 'ROW_FLOW');
  mutate('P7', 'the hunt rows lose their reasonOwner override (S and R fall back to N-PREFIX / W-GATE)', text => text.replace("reasonOwner: { 'reads-world': 'W-HUNT', 'stop-first-in-web': 'W-HUNT' }", "reasonOwner: {}"), 'ROW_UNTIL_BEFORE_OWNER');
  mutate('P8', 'W-GATE is due a day earlier but the rows keep 11-06 (slack)', text => text.replace("'W-GATE': '2026-11-06'", "'W-GATE': '2026-11-05'"), 'ROW_UNTIL_AFTER_OWNERS');
  // fix2 (review M1 / M2): the program's routes, Native action names, the film columns
  const DASH = 'ops/ro-stack/dashboard.mjs', NL = '\n';
  const SKILL_POINT = "    if (url.pathname === '/api/skill-point' && request.method === 'POST') {";
  mutate('P9', 'review E3: a new route POST /api/skill-boost queues a Native command and has no row', text => text.replace(SKILL_POINT, `${NL}    if (url.pathname === '/api/skill-boost' && request.method === 'POST') return json(response, 202, await queueServerAgentSkillPoint(account, 1, await requestBody(request)));${NL}${SKILL_POINT}`), 'ROW_MISSING', {}, DASH);
  mutate('P10', 'a new route that queues nothing and nobody classified', text => text.replace(SKILL_POINT, `${NL}    if (url.pathname === '/api/hello' && request.method === 'POST') return json(response, 200, { ok: true });${NL}${SKILL_POINT}`), 'ROUTE_UNCLASSIFIED', {}, DASH);
  mutate('P11', 'review E5a: svc.transport match.action typed service_teleport', text => text.replace("{ action: 'service_transport' }, 'native', 'service_transport'", "{ action: 'service_teleport' }, 'native', 'service_transport'"), 'ROW_ACTION_UNKNOWN');
  mutate('P12', 'stat.allocate Native action typed allocate_stat_pointt', text => text.replace("'native', 'allocate_stat_point', 'F040'", "'native', 'allocate_stat_pointt', 'F040'"), 'ROW_NATIVE_UNKNOWN');
  mutate('P13', 'social.chat goes back to the action Native does not have (social_chat)', text => text.replace("'native', CHAT, 'F061'", "'native', 'social_chat', 'F061'"), 'ROW_NATIVE_UNKNOWN');
  mutate('P14', 'the browser can send a 5th item action (discard) and no row carries it', text => text.replace("allowed = new Set(['use', 'equip', 'unequip', 'card'])", "allowed = new Set(['use', 'equip', 'unequip', 'card', 'discard'])"), 'ROW_ACTION_UNCOVERED', {}, DASH);
  mutate('P15', 'service_enter loses its travel film', text => text.replace("[G, N], { routeSet: false, film: 'travel' }),", "[G, N], { routeSet: false }),"), 'film column test');
  mutate('P16', 'the hunt rows lose the follow-up carrier (filmFollow phase -> null)', text => text.replace("film: 'travel', filmFollow: 'phase' };", "film: 'travel' };"), 'film follow-up test');
  mutate('P17', 'an entry is deleted from NOT_COMMAND_ROUTES (POST /api/preferences)', text => text.split(NL).filter(line => !line.includes("route('POST /api/preferences'")).join(NL), 'ROUTE_UNCLASSIFIED', {}, 'scripts/g211-tt/registers.mjs');
  mutate('P18', 'a queues:true debt gets a deadline before W-GATE', text => text.replace("until: '2026-11-06' };", "until: '2026-11-05' };"), 'ROW_UNTIL_BEFORE_OWNER', {}, 'scripts/g211-tt/registers.mjs');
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
  mutate('P29', 'the admin agent route (claim / farm) loses its NOT_COMMAND entry', text => text.split(NL).filter(line => !line.includes('agent\\/(autonomy|farm)')).join(NL), 'ROW_MISSING', {}, REGISTERS, false, 'ROW_MISSING:POST /api/admin/characters/:id/agent/autonomy');
  mutate('P30', 'ANY /api/state loses its NOT_COMMAND entry', text => text.split(NL).filter(line => !line.includes("route('ANY /api/state'")).join(NL), 'ROW_MISSING', {}, REGISTERS, false, 'ROW_MISSING:ANY /api/state');
  mutate('P31', 'the voice delegation loses its registration', text => text.split(NL).filter(line => !line.includes("delegate('voiceMessages.handle'")).join(NL), 'DELEGATION_UNREGISTERED', {}, REGISTERS, false, 'DELEGATION_UNREGISTERED:voiceMessages.handle');
  mutate('P32', 'a new member in the NOT_COMMAND prefix group /api/auction/', text => text.replace("'/api/auction/mail/text': 'sendText' }", "'/api/auction/mail/text': 'sendText', '/api/auction/bid': 'sendText' }"), 'ROUTE_MEMBER_UNLISTED', {}, DASH, false, 'ROUTE_MEMBER_UNLISTED:POST /api/auction/bid');
  mutate('P33', '/api/internal/health loses its reviewedSinks review', text => text.replace(", { reviewedSinks: ['questRuntimeDispatchBridge'] }", ''), 'NOT_COMMAND_QUEUES', {}, REGISTERS, false, 'NOT_COMMAND_QUEUES:ANY /api/internal/health');
  mutate('P34', 'a new sink name appears in a reviewed route (/api/internal/health also calls queueServerAgentSkillPoint)', text => text.replace("    if (url.pathname === '/api/internal/health') {", "    if (url.pathname === '/api/internal/health') {\n      void queueServerAgentSkillPoint;"), 'NOT_COMMAND_QUEUES', {}, DASH, false, 'NOT_COMMAND_QUEUES:ANY /api/internal/health');
  mutate('P19', 'POST /api/preferences is declared a queues:true debt although it queues nothing',text => text.replace("'display preferences; changes no game state')", "'display preferences; changes no game state', { queues: true, owner: 'W-GATE', until: '2026-11-06' })"), 'STALE_LEGACY:Q', {}, 'scripts/g211-tt/registers.mjs');
}

console.log('id | killed | failing tests | prefixes');
for (const entry of results) console.log(`${entry.id} | ${entry.killed ? 'KILLED' : 'SURVIVED'} | ${entry.failed?.slice(0, 2).join(' ; ')} | ${entry.prefixes?.join(',')} | ${entry.what}${entry.note ? ` | ${entry.note}` : ''}`);
const survivors = results.filter(entry => !entry.killed);
console.log(`\n${results.length} mutants, ${survivors.length} survivors`);
process.exit(survivors.length ? 1 : 0);
