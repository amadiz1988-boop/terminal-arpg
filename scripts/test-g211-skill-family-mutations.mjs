// Effective in-memory mutations: an assertion failure is required, loader errors are never kills.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
function appMutation(anchor, injected) {
  return `const app = (() => { const source = read('app.js'); const anchor = ${JSON.stringify(anchor)};
    if (source.split(anchor).length !== 2) throw new Error('MUTATION_ANCHOR');
    return source.replace(anchor, ${JSON.stringify(injected)}); })();`;
}
function uiMutation(anchor, injected) {
  return `export async function startServer(transform = (name, text) => {
    if (name !== 'app.js') return text; const anchor = ${JSON.stringify(anchor)};
    if (text.split(anchor).length !== 2) throw new Error('MUTATION_ANCHOR');
    return text.replace(anchor, ${JSON.stringify(injected)}); }) {`;
}
const mutations = [
  ['ui-native-up', 'export async function startServer(transform = (_name, text) => text) {', uiMutation('live.up === true &&', 'true &&'), 'real rendered skill buttons', '/top-bar-browser-checks.mjs'],
  ['ui-native-points', 'export async function startServer(transform = (_name, text) => text) {', uiMutation('availablePoints >= 1 &&', 'true &&'), 'real rendered skill buttons', '/top-bar-browser-checks.mjs'],
  ['ui-catalog-max', 'export async function startServer(transform = (_name, text) => text) {', uiMutation('live.up === true &&', 'live.up === true && level < skill.maxLevel &&'), 'real rendered skill buttons', '/top-bar-browser-checks.mjs'],
  ['ui-not-ready', 'export async function startServer(transform = (_name, text) => text) {', uiMutation('derived?.skillsReady === true &&', 'true &&'), 'real rendered skill buttons', '/top-bar-browser-checks.mjs'],
  ['ui-missing-basic', 'export async function startServer(transform = (_name, text) => text) {', uiMutation('return Boolean(Number.isInteger(cid)', "if (!live && skill.id === 1) return true; return Boolean(Number.isInteger(cid)"), 'real rendered skill buttons', '/top-bar-browser-checks.mjs'],
  ['ui-handle-join', 'export async function startServer(transform = (_name, text) => text) {', uiMutation('(derived?.skills ?? []).map((skill) => [Number(skill.id), skill])', '(derived?.skills ?? []).map((skill) => [skill.handle, skill])'), 'real rendered skill buttons', '/top-bar-browser-checks.mjs'],
  ['click-optimism', "const app = read('app.js');", appMutation('  skillCommandProjections.set(commandId, projection);', '  skillCommandProjections.set(commandId, projection); lastState.derived.skills[0].level++; lastState.derived.skillPoint--;'), 'real skill click', '/test-g211-fix6-app.mjs'],
  ['refusal-rollback', "const app = read('app.js');", appMutation("      $('#skillNotice').textContent = skillRefusalText(settled);", "      lastState.derived.skills[0].level = 1; lastState.derived.skillPoint = 3; $('#skillNotice').textContent = skillRefusalText(settled);"), 'real skill click', '/test-g211-fix6-app.mjs'],
  ['receipt-field-truth', "const app = read('app.js');", appMutation('    const outcome = bus.outcome(settled);', '    if (settled.receipt) { lastState.derived.skills[0].level = settled.receipt.level; lastState.derived.skillPoint = settled.receipt.points; } const outcome = bus.outcome(settled);'), 'real skill click', '/test-g211-fix6-app.mjs'],
  ['server-skill-echo', "for (const key of ['skills', 'skillsReady', 'basicSkillLevel', 'basicSkillUpgradable', 'skillPoint']) delete result[key];", '', 'server read model strips', '/dashboard-push-read-model.mjs'],
  ['cold-fence', "body = skillAuthority(body, Number(body.character?.charId ?? cid) === Number(cid) ? hot : null);", 'body = body;', 'late cold response'],
  ['basic-alias-removal', "removed: basic ? [] : [['derived', 'basicSkillLevel'], ['derived', 'basicSkillUpgradable']]", 'removed: []', 'committed Basic aliases'],
  ['equal-full-resets', 'if (sameScope && data.seq <= last)', 'if (sameScope && data.seq < last)', 'scope and sequence fences'],
  ['gap-keeps-stage', 'if (!consecutive) skills.reset(!sameScope);', 'if (!sameScope) skills.reset();', 'scope and sequence fences'],
  ['full-loses-authority', "projectSkills(projected, Object.hasOwn(f, 'sk') ? skills.accept(f.sk) : skills.view());", "if (Object.hasOwn(f, 'sk')) projectSkills(projected, skills.accept(f.sk));", 'consecutive ordinary full'],
  ['accept-invalid-up', "typeof row[2] !== 'boolean'", 'false', 'malformed skill'],
  ['overflow', 'stage.size + value.rows.length > 1641', 'false', 'malformed skill'],
  ['cross-fragment-duplicate', 'value.rows.some(([id]) => stage.has(id))', 'false', 'malformed skill'],
  ['drop-removed', 'rows.delete(id);', 'void id;', 'explicit removed'],
  ['lv-zero', 'stage.set(id, {id, level, up});', 'if (level > 0) stage.set(id, {id, level, up});', 'unknown numeric id'],
  ['early-commit', 'if (!value.more)', 'if (true)', 'fragments stay private'],
];
for (const [name, from, to, caseName, target = '/dashboard/state-delta.js'] of mutations) test(`skill mutant ${name}`, {timeout: 120000}, () => {
  const hook = `import {registerHooks} from 'node:module';
    registerHooks({load(url, context, next) { const result = next(url, context);
      if (url.endsWith(${JSON.stringify(target)})) {
        const source = String(result.source); if (source.split(${JSON.stringify(from)}).length !== 2) throw new Error('MUTATION_ANCHOR');
        return {...result, source: source.replace(${JSON.stringify(from)}, ${JSON.stringify(to)})};
      } return result; }});`;
  const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--import', `data:text/javascript,${encodeURIComponent(hook)}`,
    '--test', '--test-concurrency=1', '--test-timeout=60000', '--test-name-pattern', caseName,
    new URL('./test-g211-skill-family.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')],
    {encoding: 'utf8', timeout: 90000, maxBuffer: 2 * 1024 * 1024,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'NODE_TEST_CONTEXT'))});
  const output = child.stdout + child.stderr;
  assert.ifError(child.error);
  assert.equal(child.status, 1, output);
  assert.doesNotMatch(output, /MUTATION_ANCHOR|ReferenceError|SyntaxError|ERR_MODULE_NOT_FOUND|timed out/);
  assert.match(output, /AssertionError|ERR_ASSERTION/, output);
  console.log(`${name}: assertion killed\n${output}`);
});
