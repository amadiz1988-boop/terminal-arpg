// G8L-211 J-D3 S5: in-memory (registerHooks) mutants of the wakeReread switch. Each runs scripts/test-jd3-s5-wake-reread.mjs
// in a child; a kill is an AssertionError (never a syntax/reference error). PLAN §7: re-wiring any loader entry, a new GET
// fallback or resetting pending must die; SUB/SNAP/replay and the single-viewer stall must stay.
import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const file = name => new URL(`../ops/ro-stack/${name}`, import.meta.url).href;
const SSE = file('state-sse.mjs'), ROLLOUT = file('state-sse-rollout.mjs');
export const MUTANTS = [
  ['wake entry re-wired', SSE, [['    if (!this.settings.wakeReread) return;\n', '']]],
  ['queued/timed wake read re-wired', SSE, [['    if (!this.settings.wakeReread) { clearTimeout(state.timer); this.wakeReads.delete(characterId); this.wakeQueue.delete(characterId); return; }\n', '']]],
  ['dirty/drain read re-wired', SSE, [['    if (!this.settings.wakeReread) { viewer.dirty = false; this.pendingLoads.delete(viewer); return; } // J-D3 S5: drain reads nothing\n', '']]],
  ['GET fallback on the hint', SSE, [['    if (!this.settings.wakeReread) return;\n', '    if (!this.settings.wakeReread) { for (const v of this.byCharacter.get(Number(characterId)) ?? []) void this.loadState(v, {}); return; }\n']]],
  ['switch ignored by the broker', SSE, [['      wakeReread: settings?.wakeReread !== false,', '      wakeReread: true,']]],
  ['switch ignored by the rollout file', ROLLOUT, [['...(file.wakeReread === false ? { wakeReread: false } : {})', '...({})']]],
  ['pending hint reset on a switch', SSE, [['      wakeReread: settings?.wakeReread !== false,\n    };', '      wakeReread: settings?.wakeReread !== false,\n    };\n    this.expectedWakes.clear();']]],
  ['hint spent while switched off', SSE, [['    if (!this.settings.wakeReread) return;\n', '    if (!this.settings.wakeReread) { this.consumeActionWake(Number(characterId)); return; }\n']]],
  ['SNAP dropped', SSE, [['    else this.relay.requestSnapshot(viewer.characterId, { connect: true });', '    else void 0;']]],
  ['stall closes every viewer', SSE, [['        this.metrics.stalledClosed += 1;', '        this.metrics.stalledClosed += 1; for (const other of [...this.viewers]) if (other !== viewer) this.close(other);']]],
];

function run(target, replacements) {
  const hook = `import {registerHooks} from 'node:module';registerHooks({load(url,context,next){const result=next(url,context);
    if(url!==${JSON.stringify(target)})return result;let source=String(result.source);
    for(const [from,to] of ${JSON.stringify(replacements)})source=source.replace(from,to);return {...result,source};}});`;
  const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--import=data:text/javascript;base64,' + Buffer.from(hook).toString('base64'),
    '--test', '--test-isolation=none', '--test-reporter=tap', 'scripts/test-jd3-s5-wake-reread.mjs'], {cwd: root, encoding: 'utf8', timeout: 120_000, windowsHide: true});
  return {status: child.status, error: child.error, output: (child.stdout ?? '') + (child.stderr ?? '')};
}

test('control: the unmutated modules pass', {timeout: 150_000}, () => {
  const result = run(SSE, []);
  assert.equal(result.status, 0, result.output.slice(-2000));
});
for (const [name, target, replacements] of MUTANTS) test(`J-D3 S5 mutant killed: ${name}`, {timeout: 150_000}, () => {
  const source = readFileSync(fileURLToPath(target), 'utf8');
  for (const [from] of replacements) assert.equal(source.split(from).length, 2, `anchor must be unique: ${from}`);
  const result = run(target, replacements);
  assert.equal(result.error, undefined);
  assert.doesNotMatch(result.output, /SyntaxError|ReferenceError/, 'a broken mutant is not a kill');
  assert.equal(result.status, 1, `SURVIVED: ${name}`);
  assert.match(result.output, /AssertionError|ERR_ASSERTION/);
});
