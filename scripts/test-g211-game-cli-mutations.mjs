// In-memory load mutations; never rewrite the working tree or production files.
import test from 'node:test';
import assert from 'node:assert/strict';
import {progressChild} from './lib/progress-child.mjs';
import {readFileSync} from 'node:fs';
import {freemem} from 'node:os';
import {fileURLToPath} from 'node:url';
import {mutationResult} from './lib/g211-tt/mutation-results.mjs';

const root = new URL('../', import.meta.url);
const gate = 'ops/ro-stack/account-is-test-login.mjs';
const client = 'ops/ro-stack/tests/player-tooling/lib/game-client.mjs';
const specs = [
  {id: 'test-flag', file: gate, from: 'value?.isTest === true &&', to: 'true &&', expect: 'server test login refuses before password/session work'},
  {id: 'protected-real', file: gate, from: '!protectedCharacters.has(value.charId)', to: 'true', expect: 'server test login refuses before password/session work'},
  {id: 'session-identity', file: client, from: 'account?.characterId !== this.identity.charId', to: 'false', expect: 'CLI fails closed on old server or foreign session'},
  {id: 'closed-live-truth', file: client, from: 'const available = !this.closed &&', to: 'const available = true &&', expect: 'gap closes instead of accepting stale state'},
  {id: 'full-reset', file: client, from: "if (meta?.type === 'full' || meta?.type === 'gone') this.state = null;", to: '', expect: 'authoritative full clears omitted'},
];
const dataModule = source => 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
// Reuse the repository's structured reporter. Only assertion failures count as kills.
const reporter = dataModule(`import reporter from ${JSON.stringify(new URL('./lib/g211-tt/mutation-results.mjs', import.meta.url).href)};
async function* assertions(source) {
  for await (const event of source) {
    if (event.type === 'test:fail') {
      let assertion = false;
      for (let error = event.data.details?.error; error; error = error.cause)
        if (error.code === 'ERR_ASSERTION' || error.name === 'AssertionError') assertion = true;
      if (!assertion) continue;
    }
    yield event;
  }
}
export default source => reporter(assertions(source));`);
const hook = dataModule(`import {registerHooks} from 'node:module';
const spec = JSON.parse(process.env.G211_CLI_MUTATION);
registerHooks({load(url, context, next) {
  const loaded = next(url, context);
  if (url !== spec.url) return loaded;
  const source = String(loaded.source);
  if (source.split(spec.from).length !== 2) throw Error('MUTATION_ANCHOR');
  return {...loaded, source: source.replace(spec.from, spec.to)};
}});`);
async function run(spec) {
  assert.ok(freemem() >= 4 * 2 ** 30, 'at least 4 GiB free before mutation child');
  const env = {...process.env};
  delete env.NODE_TEST_CONTEXT;
  delete env.G211_CLI_MUTATION;
  if (spec) env.G211_CLI_MUTATION = JSON.stringify({...spec, url: new URL(spec.file, root).href});
  const result = await progressChild(process.execPath, ['--max-old-space-size=512', ...(spec ? ['--import', hook] : []),
    '--test', '--test-concurrency=1', '--test-timeout=120000', '--test-reporter=' + reporter, 'scripts/test-g211-game-cli.mjs'],
  {cwd: fileURLToPath(root), env, windowsHide: true, encoding: 'utf8', maxBuffer: 1024 * 1024});
  assert.ok(freemem() >= 3 * 2 ** 30, '3 GiB free memory floor');
  return mutationResult(result, spec?.expect);
}
test('CLI control is green; all five safety mutations die by matching assertions', {timeout: Infinity}, async context => {
  const control = await run();
  assert.equal(control.green, true, JSON.stringify(control));
  for (const spec of specs) {
    const source = readFileSync(new URL(spec.file, root), 'utf8');
    assert.equal(source.split(spec.from).length, 2, spec.id + ' has one exact anchor');
    const result = await run(spec);
    context.diagnostic(JSON.stringify({id: spec.id, killed: result.killed, matched: result.matched}));
    assert.equal(result.killed, true, JSON.stringify({id: spec.id, ...result}));
  }
});
