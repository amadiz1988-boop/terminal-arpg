// G8L-211 W1 mutation check for ops/ro-stack/dashboard/hat-effect-player.mjs (not a test-* file: run by
// tests/ops/hat-effect-player-mutants.test.ts). Each mutant is a copy of the module with one change, written to a temp
// folder (nothing in the product tree changes); tests/ops/hat-effect-player-structure.test.ts loads it through
// HATFX_PLAYER_MODULE and must fail.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const vitest = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
const source = readFileSync(new URL('../ops/ro-stack/dashboard/hat-effect-player.mjs', import.meta.url), 'utf8');

export const mutants = [
  ['anitype 3 repeat without modulo', 'case 3: result.aniframe = (from.aniframe + to.delay * delta) % layer.texcnt;', 'case 3: result.aniframe = from.aniframe + to.delay * delta;'],
  ['anitype 2 stop at end -> max', 'Math.min(from.aniframe + to.delay * delta, layer.texcnt - 1)', 'Math.max(from.aniframe + to.delay * delta, layer.texcnt - 1)'],
  ['anitype 4 reverse played forward', '(from.aniframe - to.delay * delta) % layer.texcnt', '(from.aniframe + to.delay * delta) % layer.texcnt'],
  ['anitype 1 steps by delay', 'case 1: result.aniframe = from.aniframe + to.aniframe * delta;', 'case 1: result.aniframe = from.aniframe + to.delay * delta;'],
  ['anitype default keeps the source frame', 'default: result.aniframe = 0; break;', 'default: result.aniframe = from.aniframe; break;'],
  ['delta floored to whole keys', 'const delta = keyIndex - from.frame;', 'const delta = Math.floor(keyIndex) - from.frame;'],
  ['delta off by one key', 'const delta = keyIndex - from.frame;', 'const delta = keyIndex - from.frame + 1;'],
  ['maxKey loop dropped', 'if (str.maxKey) keyIndex = keyIndex % str.maxKey;', ''],
  ['maxKey loop one key longer', 'keyIndex = keyIndex % str.maxKey;', 'keyIndex = keyIndex % (str.maxKey + 1);'],
  ['blank reset keeps the clock', 'this.startTick = tick;\n      this.lastValid = {};', 'this.lastValid = {};'],
  ['blank reset keeps the cache', 'this.startTick = tick;\n      this.lastValid = {};', 'this.startTick = tick;'],
  ['blank reset also when maxKey is 0', 'if (!anyFreshFrame && str.maxKey > 0) {', 'if (!anyFreshFrame) {'],
  ['blank layer cache not drawn', '} else if (this.lastValid[i]) {', '} else if (false) {'],
  ['D3DBLEND 6 and 7 swapped', '6: 0x0303, 7: 0x0304', '6: 0x0304, 7: 0x0303'],
  ['D3DBLEND 14 -> constant alpha', '14: 0x8001', '14: 0x8003'],
  ['D3DBLEND 3 -> dst color', '3: 0x0300', '3: 0x0306'],
  ['static frame drawn without a later source', 'if (to && lastSource <= from.frame) return false;', 'if (false) return false;'],
  ['morph without adjacency', 'if (toId !== fromId + 1 || to.frame !== from.frame) {', 'if (toId < 0 || to.frame !== from.frame) {'],
  ['yOffset not flipped', '(animat.pos[1] - 320) * 1 - this.yOffset', '(animat.pos[1] - 320) * 1 + this.yOffset'],
  ['entity size ignored', 'const sizeScale = (this.xSize + this.ySize) / 2 / 5;', 'const sizeScale = 1;'],
  ['strip corners in file order', 'animat.xy[3] * cornerScale, animat.xy[2] * cornerScale]', 'animat.xy[2] * cornerScale, animat.xy[3] * cornerScale]'],
  ['negative frame drawn', 'if (material >= 0 && material < layer.texcnt) {', 'if (material < layer.texcnt) {'],
  ['angle not converted from file units', 'angle: r[23] / RAW_ANGLE,', 'angle: r[23],'],
  ['delta key +Infinity delay lost', 'delay: r[DELAY] ?? Infinity,', 'delay: r[DELAY] ?? 0,'],
];

function run(dir, [name, from, to]) {
  const at = source.indexOf(from);
  if (at < 0 || source.indexOf(from, at + 1) >= 0) return Promise.resolve({ name, code: -1, out: `MUTANT_ANCHOR ${at < 0 ? 'missing' : 'ambiguous'}` });
  const file = join(dir, `${mutants.findIndex(m => m[0] === name)}.mjs`);
  writeFileSync(file, source.slice(0, at) + to + source.slice(at + from.length));
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--max-old-space-size=1024', vitest, 'run', 'tests/ops/hat-effect-player-structure.test.ts'], {
      cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HATFX_PLAYER_MODULE: file },
    });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => resolve({ name, code, out }));
  });
}

export async function runMutants(parallel = 4) {
  const dir = mkdtempSync(join(tmpdir(), 'hatfx-mutants-'));
  try {
    const queue = [...mutants], results = [];
    await Promise.all(Array.from({ length: parallel }, async () => {
      while (queue.length) results.push(await run(dir, queue.shift()));
    }));
    const toolErrors = results.filter(r => r.code === -1 || !/Tests\s+\d/.test(r.out)).map(r => `${r.name}: ${r.out.slice(-300)}`);
    return { total: results.length, survived: results.filter(r => r.code === 0).map(r => r.name), toolErrors };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) console.log(JSON.stringify(await runMutants(), null, 1));
