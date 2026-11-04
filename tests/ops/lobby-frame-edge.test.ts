// Automatically collected by vitest.config.ts: tests/**/*.test.ts.
// Native Node loading lets registerHooks mutate CSS only in memory, never in the checkout.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {it} from 'vitest';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const cssUrl = new URL('../../ops/ro-stack/dashboard/lobby-stage.css', import.meta.url).href;
const checkUrl = new URL('../../scripts/lib/lobby-frame-edge-check.mjs', import.meta.url).href;
const scaleDeclaration = 'scale: calc(1 - (1 - var(--breakout-recede-scale)) * var(--breakout-k, 0));';
const maskDeclaration = 'var(--breakout-cutout-mask)';
const mutants = [
  {name: 'scale value 1 -> 0.97', from: '--breakout-recede-scale: 1;', to: '--breakout-recede-scale: 0.97;', reason: 'FRAME_COVERS_VIEWPORT'},
  {name: 'delete scale declaration', from: scaleDeclaration, to: '', reason: 'CUSTOM_RECEDE_SCALE_APPLIED'},
  {name: 'remove cutout mask', from: maskDeclaration, to: 'none', reason: 'CUTOUT_FOUR_EDGE_MASK'},
  {name: 'zero feather width', from: '--breakout-cutout-feather: 3%;', to: '--breakout-cutout-feather: 0%;', reason: 'CUTOUT_FEATHER_POSITIVE'},
];

type Mutation = typeof mutants[number];
function run(mutation?: Mutation) {
  const script = `
    import assert from 'node:assert/strict';
    import {readFileSync} from 'node:fs';
    import {registerHooks} from 'node:module';
    const target = ${JSON.stringify(cssUrl)}, mutation = ${JSON.stringify(mutation ?? null)};
    registerHooks({load(url, context, next) {
      if (url !== target) return next(url, context);
      let css = readFileSync(new URL(url), 'utf8');
      if (mutation) {
        assert.ok(css.includes(mutation.from), 'MUTATION_ANCHOR_NOT_FOUND');
        css = css.replaceAll(mutation.from, mutation.to);
        console.log('MUTATION_APPLIED', mutation.name);
      }
      return {format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(css)};
    }});
    const {default: css} = await import(target);
    const {checkFrameEdge} = await import(${JSON.stringify(checkUrl)});
    await checkFrameEdge(css);
    console.log('FRAME_EDGE_PASS');
  `;
  const result = spawnSync(process.execPath, ['--max-old-space-size=1024', '--input-type=module', '-e', script], {
    cwd: repo, encoding: 'utf8', timeout: 90000,
    env: {...process.env, LOBBY_OUT: process.env.LOBBY_OUT || join(tmpdir(), 'lobby-frame-edge')},
  });
  console.log(result.stdout);
  if (result.stderr) console.log(result.stderr);
  assert.ifError(result.error);
  assert.equal(result.signal, null, 'browser check exited normally');
  assert.doesNotMatch(result.stderr, /TypeError|ReferenceError|SyntaxError|ERR_MODULE_NOT_FOUND|MUTATION_ANCHOR_NOT_FOUND/);
  return result;
}

it('shock film stays full-frame through the real clock and honors the public scale token', () => {
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /FRAME_EDGE_PASS/);
}, 120000);

it.each(mutants)('kills in-memory mutation: $name for its expected browser assertion', mutation => {
  const result = run(mutation);
  assert.equal(result.status, 1, 'mutant must fail');
  assert.match(result.stdout, /MUTATION_APPLIED/);
  assert.match(result.stderr, /AssertionError/);
  assert.ok(result.stderr.includes(mutation.reason), `expected assertion reason: ${mutation.reason}`);
}, 120000);
