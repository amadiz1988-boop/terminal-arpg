// Effective in-memory mutations: an assertion failure is required, loader errors are never kills.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
function appMutation(anchor, injected) {
  return `const app = (() => { const source = playerPageSource(); const anchor = ${JSON.stringify(anchor)};
    if (source.split(anchor).length !== 2) throw new Error('MUTATION_ANCHOR');
    return source.replace(anchor, ${JSON.stringify(injected)}); })();`;
}
function uiMutation(anchor, injected, file = 'app.js') {
  return `export async function startDashboardServer(transform = (name, text) => {
    if (name !== ${JSON.stringify(file)}) return text; const anchor = ${JSON.stringify(anchor)};
    if (text.split(anchor).length !== 2) throw new Error('MUTATION_ANCHOR');
    return text.replace(anchor, ${JSON.stringify(injected)}); }) {`;
}
const mutations = [
  ['missing-helper-silently-ignored', "assert.doesNotThrow(() => vm.runInContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), ctx));", "assert.doesNotThrow(() => vm.runInContext(readFileSync(new URL('../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8').replace(\"throw new Error('StateDelta missing skill-family.js');\", \"return {createSkillController() { return {delta() {}, authoritative: body => body}; }};\"), ctx));", 'core without skill-family', '/test-g211-skill-family.mjs'],
  ['cold-authority-mutates-input', 'character: {...stripped.character}, derived: {...stripped.derived}', 'character: stripped.character, derived: stripped.derived', 'cold authority is pure'],
  ['cold-shape-adds-empty-derived', 'const withoutSkillFacts = body => hasSkillFacts(body) ? skillFamily().withoutSkillFacts(body) : body;', 'const withoutSkillFacts = body => hasSkillFacts(body) ? skillFamily().withoutSkillFacts(body) : {...body, derived: body.derived ?? {}};', 'old Native without skills', '/dashboard/state-delta.js'],
  ['unready-gap-extra-render', 'if (!clear && !wasReady) return null;', 'void wasReady;', 'old Native without skills'],
  ['unavailable-points-label', 'export async function startDashboardServer(transform) {', uiMutation("derived?.skillPoint ?? c.skillPoint ?? '—'", 'derived?.skillPoint ?? c.skillPoint', 'player-character.js'), 'missing Native points render', '/dashboard-browser-fixture.mjs'],
  ['hunt-handle-presentation', 'export async function startDashboardServer(transform) {', uiMutation('skills: skillPresentationRows(),', 'skills: lastState?.derived?.skills ?? [],'), 'numeric Native rows preserve', '/dashboard-browser-fixture.mjs'],
  ['passive-handle-presentation', 'export async function startDashboardServer(transform) {', uiMutation('    skillPresentationRows()\n      .filter', '    (lastState?.derived?.skills ?? [])\n      .filter', 'player-combat-log.js'), 'numeric Native rows preserve', '/dashboard-browser-fixture.mjs'],
  ['catalog-must-not-supply-levels', 'export async function startDashboardServer(transform) {', uiMutation('({...row, handle: catalog.get(row.id)})', '({...row, level: 10, handle: catalog.get(row.id)})'), 'numeric Native rows preserve', '/dashboard-browser-fixture.mjs'],
  ['stale-point-tombstone', "!Object.hasOwn(path.length === 1 ? hot : hot[path[0]] ?? {}, path.at(-1))", 'true', 'a later Native point field'],
  ['fresh-client-replays-old-id', 'resume && !forceFull ? parseEventId(lastEventId) : null', '!forceFull ? parseEventId(lastEventId) : null', 'fresh and forceFull viewers', '/state-sse.mjs'],
  ['force-full-replays-old-id', 'resume && !forceFull ? parseEventId(lastEventId) : null', 'resume ? parseEventId(lastEventId) : null', 'fresh and forceFull viewers', '/state-sse.mjs'],
  ['ready-delta-overflow', 'if (size > 1641) return invalidate();', 'void 0;', 'revoked skill stages'],
  ['ui-lazy-assets-race', 'export async function startDashboardServer(transform) {', uiMutation('if (!skillTreeData) return;', 'void 0;', 'player-skills.js'), 'real rendered skill buttons', '/dashboard-browser-fixture.mjs'],
  ['server-full-keeps-envelope', 'delete f.sk;', 'void 0;', 'server mirror exposes normalized', '/pa-live-projection.mjs'],
  ['server-delta-merges-envelope', "if (key === 'sk') continue;", 'void 0;', 'server mirror exposes normalized', '/pa-live-projection.mjs'],
  ['stream-stage-survives-generation', 'export async function startDashboardServer(transform) {', uiMutation("function closeStateStream() {\n  if (typeof stateDeltaClient !== 'undefined') stateDeltaClient?.release?.();", 'function closeStateStream() {'), 'ending a real stream scope', '/dashboard-browser-fixture.mjs'],
  ['service-skill-echo', 'export async function startDashboardServer(transform) {', uiMutation("applyPushed(typeof stateDeltaClient === 'undefined' ? data.state : stateDeltaClient.authoritative(data.state, null, true))", 'applyPushed(data.state)'), 'real auxiliary service', '/dashboard-browser-fixture.mjs'],
  ['entry-skill-echo', 'export async function startDashboardServer(transform) {', uiMutation("if (typeof stateDeltaClient !== 'undefined') incoming = stateDeltaClient.authoritative(incoming, null, true);", 'incoming = incoming;'), 'real auxiliary service', '/dashboard-browser-fixture.mjs'],
  ['ui-unknown-id-dropped', 'export async function startDashboardServer(transform) {', uiMutation('(derived?.skills ?? []).filter(row => !listed.has(row.id))', '(derived?.skills ?? []).filter(row => false && !listed.has(row.id))', 'player-skills.js'), 'real rendered skill buttons', '/dashboard-browser-fixture.mjs'],
  ['ui-native-up', 'export async function startDashboardServer(transform) {', uiMutation('live.up === true &&', 'true &&', 'player-character.js'), 'real rendered skill buttons', '/dashboard-browser-fixture.mjs'],
  ['ui-native-points', 'export async function startDashboardServer(transform) {', uiMutation('availablePoints >= 1 &&', 'true &&', 'player-character.js'), 'real rendered skill buttons', '/dashboard-browser-fixture.mjs'],
  ['ui-catalog-max', 'export async function startDashboardServer(transform) {', uiMutation('live.up === true &&', 'live.up === true && level < skill.maxLevel &&', 'player-character.js'), 'real rendered skill buttons', '/dashboard-browser-fixture.mjs'],
  ['ui-not-ready', 'export async function startDashboardServer(transform) {', uiMutation('derived?.skillsReady === true &&', 'true &&', 'player-character.js'), 'real rendered skill buttons', '/dashboard-browser-fixture.mjs'],
  ['ui-missing-basic', 'export async function startDashboardServer(transform) {', uiMutation('return Boolean(Number.isInteger(cid)', "if (!live && skill.id === 1) return true; return Boolean(Number.isInteger(cid)", 'player-character.js'), 'real rendered skill buttons', '/dashboard-browser-fixture.mjs'],
  ['ui-handle-join', 'export async function startDashboardServer(transform) {', uiMutation('(derived?.skills ?? []).map((skill) => [Number(skill.id), skill])', '(derived?.skills ?? []).map((skill) => [skill.handle, skill])', 'player-skills.js'), 'real rendered skill buttons', '/dashboard-browser-fixture.mjs'],
  ['click-optimism', "const app = playerPageSource();", appMutation('  skillCommandProjections.set(commandId, projection);', '  skillCommandProjections.set(commandId, projection); lastState.derived.skills[0].level++; lastState.derived.skillPoint--;'), 'real skill click', '/test-g211-fix6-app.mjs'],
  ['refusal-rollback', "const app = playerPageSource();", appMutation("      $('#skillNotice').textContent = skillRefusalText(settled);", "      lastState.derived.skills[0].level = 1; lastState.derived.skillPoint = 3; $('#skillNotice').textContent = skillRefusalText(settled);"), 'real skill click', '/test-g211-fix6-app.mjs'],
  ['receipt-field-truth', "const app = playerPageSource();", appMutation('    const outcome = bus.outcome(settled);', '    if (settled.receipt) { lastState.derived.skills[0].level = settled.receipt.level; lastState.derived.skillPoint = settled.receipt.points; } const outcome = bus.outcome(settled);'), 'real skill click', '/test-g211-fix6-app.mjs'],
  ['tt-required-dirty-ignored', "if (index > 0 && ['skills', 'jobChange'].some(cell => !got.includes(cell)))", 'if (false)', 'TT skill B2', '/g211-tt/runner.mjs'],
  ['tt-skill-prefix-published', '{reset: true, rows: [[65000, 0, true]], removed: [], more: true}', '{reset: true, rows: [[65000, 0, true]], removed: [], more: false}', 'TT skill B2', '/g211-tt/runner.mjs'],
  ['native-full-drops-stage', "vm.runInContext(readRepo('ops/ro-stack/dashboard/skill-family.js'), ctx);", "vm.runInContext(readRepo('ops/ro-stack/dashboard/skill-family.js').replace('if (!consecutive) skills.reset(!sameScope);', 'skills.reset(!sameScope);'), ctx);", 'fixed Native producer transcript', '/g211-tt/page.mjs'],
  ['native-server-drops-baseline', "if (Object.hasOwn(f, 'sk')) skill.accept(f.sk);", 'void 0;', 'fixed Native producer transcript', '/pa-live-projection.mjs'],
  ['native-server-drops-delta', "if (Object.hasOwn(event.f, 'sk')) entry.skill.accept(event.f.sk);", 'void 0;', 'fixed Native producer transcript', '/pa-live-projection.mjs'],
  ['server-chain-loads-browser-core', "import vm from 'node:vm';", "import vm from 'node:vm'; import './dashboard/state-delta.js';", 'server state-sse import keeps the browser command channel', '/pa-live-projection.mjs'],
  ['server-chain-skill-global', "import vm from 'node:vm';", "import vm from 'node:vm'; import './dashboard/skill-family.js';", 'server state-sse import keeps the browser command channel', '/pa-live-projection.mjs'],
  ['skills-only-ignored', 'export async function startDashboardServer(transform) {', uiMutation('if (skillsOnly || !hot ||', 'if (!hot ||', 'state-delta.js'), 'keep their own position', '/dashboard-browser-fixture.mjs'],
  ['service-full-authority', 'export async function startDashboardServer(transform) {', uiMutation('stateDeltaClient.authoritative(data.state, null, true)', 'stateDeltaClient.authoritative(data.state)'), 'keep their own position', '/dashboard-browser-fixture.mjs'],
  ['entry-full-authority', 'export async function startDashboardServer(transform) {', uiMutation('stateDeltaClient.authoritative(incoming, null, true)', 'stateDeltaClient.authoritative(incoming)'), 'keep their own position', '/dashboard-browser-fixture.mjs'],
  ['fresh-points-removal', "else projected.removed.push(['character', 'skillPoint'], ['derived', 'skillPoint']);", 'else void 0;', 'ordinary full retains Native points'],
  ['ordinary-full-points', "if (sameScope && Object.hasOwn(hot?.derived ?? {}, 'skillPoint'))", 'if (false)', 'ordinary full retains Native points'],
  ['server-skill-echo', "for (const key of ['skills', 'skillsReady', 'basicSkillLevel', 'basicSkillUpgradable', 'skillPoint']) delete result[key];", '', 'server read model strips', '/dashboard-push-read-model.mjs'],
  ['cold-fence', "if (skills || hasSkillFacts(body)) body = skillState().authoritative(body);", 'if (skills || hasSkillFacts(body)) body = body;', 'late cold response'],
  ['basic-alias-removal', "removed: basic ? [] : [['derived', 'basicSkillLevel'], ['derived', 'basicSkillUpgradable']]", 'removed: []', 'committed Basic aliases'],
  ['equal-full-resets', 'if (fullScope.duplicate)', 'if (false)', 'scope and sequence fences', '/dashboard/skill-family.js'],
  ['equal-full-skips-cold-body', "if (epoch === data.epoch && cid === data.cid && data.seq < last) return 'dup';", "if (epoch === data.epoch && cid === data.cid && data.seq <= last) return data.seq === last ? 'full' : 'dup';", 'equal-seq mirror resume full'],
  ['gap-keeps-stage', 'if (!consecutive) skills.reset(!sameScope);', 'if (!sameScope) skills.reset();', 'scope and sequence fences'],
  ['full-loses-authority', "projectSkills(projected, Object.hasOwn(f, 'sk') ? skills.accept(f.sk) : skills.view());", "if (Object.hasOwn(f, 'sk')) projectSkills(projected, skills.accept(f.sk));", 'consecutive ordinary full'],
  ['accept-invalid-up', "typeof row[2] !== 'boolean'", 'false', 'malformed skill'],
  ['overflow', 'stage.size + value.rows.length > 1641', 'false', 'malformed skill'],
  ['cross-fragment-duplicate', 'value.rows.some(([id]) => stage.has(id))', 'false', 'malformed skill'],
  ['drop-removed', 'rows.delete(id);', 'void id;', 'explicit removed'],
  ['lv-zero', 'stage.set(id, {id, level, up});', 'if (level > 0) stage.set(id, {id, level, up});', 'unknown numeric id'],
  ['early-commit', 'if (!value.more)', 'if (true)', 'fragments stay private'],
];
const controls = new Set();
const childEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT'));
function runCase(caseName, hook) {
  return spawnSync(process.execPath, ['--max-old-space-size=512', ...(hook ? ['--import', `data:text/javascript,${encodeURIComponent(hook)}`] : []),
    '--test', '--test-reporter=tap', '--test-concurrency=1', '--test-timeout=60000', '--test-name-pattern', caseName,
    new URL('./test-g211-skill-family.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')],
    {encoding: 'utf8', timeout: 90000, maxBuffer: 2 * 1024 * 1024, env: childEnv});
}
const helperMutations = new Set(['cold-authority-mutates-input', 'cold-shape-adds-empty-derived', 'unready-gap-extra-render',
  'ready-delta-overflow', 'fresh-points-removal', 'ordinary-full-points', 'basic-alias-removal', 'gap-keeps-stage',
  'full-loses-authority', 'accept-invalid-up', 'overflow', 'cross-fragment-duplicate', 'drop-removed', 'lv-zero', 'early-commit']);
for (const [name, from, to, caseName, target = helperMutations.has(name) ? '/dashboard/skill-family.js' : '/dashboard/state-delta.js'] of mutations) test(`skill mutant ${name}`, {timeout: 240000}, () => {
  if (!controls.has(caseName)) {
    const control = runCase(caseName), output = control.stdout + control.stderr;
    assert.ifError(control.error); assert.equal(control.status, 0, `unmutated control failed:\n${output}`);
    assert.match(output, /# tests [1-9]\d*/, 'control must execute a test');
    controls.add(caseName);
    console.log(`control ${caseName}: passed`);
  }
  // This resume case loads the browser through vm, so mutate its actual disk read, not ESM evaluation.
  const hook = name === 'equal-full-skips-cold-body' ? `import fs from 'node:fs'; import {syncBuiltinESMExports} from 'node:module';
    const original = fs.readFileSync;
    fs.readFileSync = function(file, ...args) {
      const result = original.call(this, file, ...args);
      if (!String(file).replaceAll('\\\\', '/').endsWith(${JSON.stringify(target)})) return result;
      const source = String(result), from = ${JSON.stringify(from)};
      if (source.split(from).length !== 2) throw Error('MUTATION_ANCHOR');
      const changed = source.replace(from, ${JSON.stringify(to)});
      return typeof result === 'string' ? changed : Buffer.from(changed);
    }; syncBuiltinESMExports();` : `import {registerHooks} from 'node:module';
    registerHooks({load(url, context, next) { const result = next(url, context);
      if (url.endsWith(${JSON.stringify(target)})) {
        const source = String(result.source); if (source.split(${JSON.stringify(from)}).length !== 2) throw new Error('MUTATION_ANCHOR');
        return {...result, source: source.replace(${JSON.stringify(from)}, ${JSON.stringify(to)})};
      } return result; }});`;
  const child = runCase(caseName, hook);
  const output = child.stdout + child.stderr;
  assert.ifError(child.error);
  assert.equal(child.status, 1, output);
  assert.doesNotMatch(output, /MUTATION_ANCHOR|ReferenceError|SyntaxError|ERR_MODULE_NOT_FOUND|timed out/);
  assert.match(output, /AssertionError|ERR_ASSERTION/, output);
  console.log(`${name}: assertion killed\n${output}`);
});
