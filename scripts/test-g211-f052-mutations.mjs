import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {freemem} from 'node:os';
import {readRepo} from './lib/g211-tt/dashboard-slice.mjs';
import {mutationResult} from './lib/g211-tt/mutation-results.mjs';

const dataUrl = text => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const reporter = dataUrl(`import reporter from ${JSON.stringify(new URL('./lib/g211-tt/mutation-results.mjs', import.meta.url).href)};
async function* assertions(events) {
  for await (const event of events) {
    if (event.type === 'test:fail') {
      let assertion = false;
      for (let error = event.data.details?.error; error; error = error.cause)
        if (error.code === 'ERR_ASSERTION' || error.name === 'AssertionError') assertion = true;
      if (!assertion) continue;
    }
    yield event;
  }
}
export default events => reporter(assertions(events));`);
const refusal = "throw new HttpError(409, '自動技能設定目前停用', 0, 'SKILL_AUTOMATION_DISABLED', 'invalid');";
const cleanup = "row.querySelectorAll('input, select').forEach((element) => { element.disabled = false; });";
const specs = [
  ['status', 'source', refusal, refusal.replace('409', '202')],
  ['reason', 'source', refusal, refusal.replace('自動技能設定目前停用', '其他原因')],
  ['code', 'source', refusal, refusal.replace('SKILL_AUTOMATION_DISABLED', 'CAPABILITY_NOT_NATIVE')],
  ['resend-readback', 'source', refusal, refusal.replace("'invalid'", "'refused'")],
  ...['readCharacterControllerStatus(account, 30)', 'sql("SELECT 1")', 'queueSkillAutomation(account, body)', 'stopWorker(account)', 'waitForCommandResult(account)', 'setAutomationIntent(account.accountId, true)']
    .map(call => [call, 'source', refusal, `{ await ${call}; ${refusal} }`]),
  ['refresh', 'app', cleanup, 'await refresh(); ' + cleanup],
  ['unlock', 'app', cleanup, cleanup.replace('= false', '= true')],
  ['refused-toggle', 'ui', 'toggle.checked = selected;', 'toggle.checked = !selected;'],
  ['refused-threshold', 'ui', 'element.value = String(selected ? active[key] || fallback : fallback);', 'element.value = String(10);'],
  ['uncertain-rollback', 'ui', "if (error.payload?.admission === 'refused') {", 'if (true) {'],
];
const run = spec => {
  assert.ok(freemem() >= 4 * 2 ** 30, 'mutation memory floor 4 GiB');
  const imports = [];
  if (spec) {
    const [, variable, from, to] = spec;
    const file = variable === 'ui' ? 'ops/ro-stack/dashboard/skill-automation-ui.js' : variable === 'app' ? 'ops/ro-stack/dashboard/app.js' : 'ops/ro-stack/dashboard.mjs';
    assert.equal(readRepo(file).split(from).length, 2, 'unique production mutation anchor');
    const anchor = `const ${variable} = readRepo('${file}');`;
    // A load hook changes only the fixture's in-memory production source. No mutant file is written.
    imports.push('--import', dataUrl(`import {registerHooks} from 'node:module';
registerHooks({load(url, context, nextLoad) {
  const loaded = nextLoad(url, context);
  if (url !== ${JSON.stringify(new URL('./lib/f052-fixture.mjs', import.meta.url).href)}) return loaded;
  const text = String(loaded.source), anchor = ${JSON.stringify(anchor)};
  if (text.split(anchor).length !== 2) throw new Error('MUTATION_ANCHOR');
  return {...loaded, source: text.replace(anchor, ${JSON.stringify(anchor.slice(0, -1) + `.replace(${JSON.stringify(from)}, ${JSON.stringify(to)});`)})};
}});`));
  }
  const env = {...process.env}; delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, ['--max-old-space-size=512', ...imports, '--test', '--test-concurrency=1', '--test-timeout=15000', '--test-reporter=' + reporter,
    'scripts/test-g211-f052-refusal.mjs', 'scripts/test-g211-f052-browser.mjs'],
  {cwd: new URL('../', import.meta.url), env, windowsHide: true, encoding: 'utf8', timeout: 45000, maxBuffer: 2 * 1024 ** 2});
};

test('F052 census rejects any additional invalid site', {timeout: 30000}, () => {
  const target = new URL('./test-w2-fix13-admission.mjs', import.meta.url).href;
  const hook = dataUrl(`import {registerHooks} from 'node:module';
registerHooks({load(url, context, nextLoad) {
  const loaded = nextLoad(url, context);
  if (url !== ${JSON.stringify(target)}) return loaded;
  const text = String(loaded.source), anchor = 'const source = ';
  if (text.split(anchor).length !== 2) throw new Error('MUTATION_ANCHOR');
  return {...loaded, source: text.replace(anchor, anchor + ${JSON.stringify(JSON.stringify("throw new HttpError(409, 'EXTRA_STATE_REFUSAL', 0, '', 'invalid');\n") + ' + ')})};
}});`);
  const env = {...process.env}; delete env.NODE_TEST_CONTEXT;
  const args = ['--max-old-space-size=512', '--test', '--test-timeout=10000', '--test-reporter=' + reporter, 'scripts/test-w2-fix13-admission.mjs'];
  const options = {cwd: new URL('../', import.meta.url), env, windowsHide: true, encoding: 'utf8', timeout: 15000};
  assert.equal(mutationResult(spawnSync(process.execPath, args, options)).green, true);
  const verdict = mutationResult(spawnSync(process.execPath, ['--import', hook, ...args], options), 'only body checks');
  assert.equal(verdict.killed, true, JSON.stringify(verdict));
});

test('F052 in-memory production mutations have zero survivors', {timeout: 180000}, () => {
  assert.equal(mutationResult(run()).green, true, 'unmodified control is green');
  let killed = 0;
  for (const spec of specs) {
    const result = run(spec), verdict = mutationResult(result, 'F052');
    assert.equal(verdict.killed, true, `${spec[0]}: ${JSON.stringify(verdict)} ${result.stderr}`);
    killed++;
  }
  console.log(`F052 mutations: ${killed}/${specs.length} killed, 0 survivors`);
});
