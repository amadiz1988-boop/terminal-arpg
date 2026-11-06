import test from 'node:test';
import assert from 'node:assert/strict';
import {progressChild} from './lib/progress-child.mjs';
import {readFileSync} from 'node:fs';
import {ensureFreeMemory} from './lib/resource-wait.mjs';
import {fileURLToPath} from 'node:url';
import {mutationResult} from './lib/g211-tt/mutation-results.mjs';
const root = new URL('../', import.meta.url), cli = 'ops/ro-stack/tests/player-tooling/admin-game-cli.mjs';
const audit = 'ops/ro-stack/tests/player-tooling/lib/admin-audit.mjs';
const client = 'ops/ro-stack/tests/player-tooling/lib/game-client.mjs';
const specs = [
  {file: cli, from: 'JSON.parse(parts[2] ||', to: "JSON.parse(parts[2]?.split(/\\s+/).join(' ') ||", expect: 'CLI parser preserves spaces'},
  {file: client, from: "if (url.origin !== this.origin || url.username || url.password)", to: 'if (false)', expect: 'arbitrary character uses server actor'},
  {file: client, from: "if (!['GET', 'HEAD', 'OPTIONS'].includes(method))", to: "if (method === 'POST')", expect: 'every table id'},
  {file: client, from: '}), {signal});', to: '}));', expect: 'close cancels the parser body'},
  {file: cli, from: "if (!['127.0.0.1', '[::1]'].includes(url.hostname))", to: 'if (false)', expect: 'admin numeric loopback only'},
  {file: audit, from: 'fsyncSync(this.fd);', to: '', expect: 'journal fsync precedes sends'},
  {file: audit, from: 'if (size + this.reserved + 8 * RECORD > CAP)', to: 'if (false)', expect: 'journal cap, record bounds'},
  {file: cli, from: "response.status !== 202 && row.kind === 'web'", to: 'true', expect: '202 is nonterminal'},
  {file: cli, from: "status: 'HTTP_COMPLETED'", to: "status: 'CONFIRMED'", expect: 'every table id'},
  {file: cli, from: 'if (bus.isTerminal(bus.latest(commandId))) return;',
    to: "if (bus.isTerminal(bus.latest(commandId))) {op.write({event: 'result', status: 'REFUSED'}); return;}", expect: 'Native terminal before HTTP'},
];
const data = text => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const hook = data(`import {registerHooks} from 'node:module';
const spec = JSON.parse(process.env.G211_ADMIN_MUTATION);
registerHooks({load(url, context, next) {
 const loaded = next(url, context); if (url !== spec.url) return loaded;
 const source = String(loaded.source); if (source.split(spec.from).length !== 2) throw Error('MUTATION_ANCHOR');
 return {...loaded, source: source.replace(spec.from, spec.to)};
}});`);
const reporter = data(`import reporter from ${JSON.stringify(new URL('./lib/g211-tt/mutation-results.mjs', import.meta.url).href)};
async function* assertions(source) {for await (const event of source) {
 if (event.type === 'test:fail') {
  let valid = false; for (let error = event.data.details?.error; error; error = error.cause)
   if (error.code === 'ERR_ASSERTION' || error.name === 'AssertionError') valid = true;
  if (!valid) continue;
 } yield event;
}}
// Cancellation regressions have no completion event; r4 delegates their boundary to node:test.
export default async function* (source) {
 const timeouts = [];
 async function* capture() {for await (const event of source) {
  if (event.type === 'test:fail' && !event.data.skip && !event.data.todo &&
      event.data.details?.error?.failureType === 'testTimeoutFailure')
   timeouts.push({type: 'timeout', name: event.data.name, file: event.data.file});
  yield event;
 }}
 yield* reporter(assertions(capture()));
 for (const timeout of timeouts) yield JSON.stringify(timeout) + '\\n';
}`);
async function run(spec) {
  ensureFreeMemory(4 * 2 ** 30);
  const env = {...process.env}; delete env.NODE_TEST_CONTEXT; delete env.G211_ADMIN_MUTATION;
  if (spec) env.G211_ADMIN_MUTATION = JSON.stringify({...spec, url: new URL(spec.file, root).href});
  const result = await progressChild(process.execPath, ['--max-old-space-size=512', ...(spec ? ['--import', hook] : []),
    '--test', '--test-concurrency=1', '--test-timeout=120000', '--test-reporter=' + reporter, 'scripts/test-admin-game-cli.mjs', 'scripts/test-g211-cli-shutdown.mjs'],
  {cwd: fileURLToPath(root), env, windowsHide: true, encoding: 'utf8', maxBuffer: 1024 * 1024});
  ensureFreeMemory(3 * 2 ** 30);
  const outcome = mutationResult(result, spec?.expect);
  if (spec?.expect === 'close cancels the parser body') {
    const records = result.stdout.trim().split('\n').map(line => JSON.parse(line));
    const timeouts = records.filter(row => row.type === 'timeout' &&
      row.name === 'close cancels the parser body even when transport does not forward abort to its reader' &&
      row.file?.endsWith('test-g211-cli-shutdown.mjs'));
    const summary = records.findLast(row => row.type === 'summary');
    outcome.killed = !result.error && !result.signal && result.status === 1 &&
      summary?.success === false && summary.counts.cancelled === 1 && timeouts.length === 1;
    outcome.timeouts = timeouts;
    if (outcome.killed) outcome.note = 'exact node:test cancellation timeout';
  }
  return outcome;
}
// Each mutation owns its timeout: max(60s, 3 x measured control run). The outer cap is only a runaway backstop, so one slow
// mutation under host load fails alone instead of timing out the whole file (G8L-211). Infinity would inherit the 120s runner cap.
test('admin CLI control passes and ten boundary mutations die by matching assertions or the exact cancellation timeout', {timeout: 3600000}, async t => {
  const started = Date.now();
  const control = await run(); assert.equal(control.green, true, JSON.stringify(control));
  const mutantTimeout = Math.max(60000, 3 * (Date.now() - started));
  for (const [index, spec] of specs.entries()) await t.test(`${index + 1}: ${spec.expect}`, {timeout: mutantTimeout}, async t => {
    assert.equal(readFileSync(new URL(spec.file, root), 'utf8').split(spec.from).length, 2);
    const result = await run(spec); t.diagnostic(JSON.stringify({anchor: spec.from, ...result}));
    assert.equal(result.killed, true, JSON.stringify(result));
  });
});
