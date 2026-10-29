// G8L-211 W1 mutation check for ops/ro-stack/dashboard/hat-effect-player.mjs (not a test-* file: run by
// tests/ops/hat-effect-player-mutants.test.ts). Each mutant is a copy of the module with one change, written to a temp
// folder (nothing in the product tree changes); tests/ops/hat-effect-player-structure.test.ts loads it through
// HATFX_PLAYER_MODULE and must fail. Pixel mutants (shader, blend, canvas) are drawn in a browser against the `unsaturated`
// case of tests/ops/fixtures/hat-effect-pixel-case.mjs and must exceed its 2/255-on-0.1% bound (run by
// tests/ops/hat-effect-player-pixel-mutants.test.ts).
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

// "Texture not resized to a power of two" survives these (1:1 UVs, LINEAR: near-identical pixels); W2's memory accounting covers it.
export const pixelMutants = [
  ['pure black not discarded', ' || (fragColor.r == 0.0 && fragColor.g == 0.0 && fragColor.b == 0.0)', ''],
  ['additive writes alpha', 'return [srcRgb, GL.ONE, GL.ZERO, GL.ONE];', 'return [srcRgb, GL.ONE, GL.ONE, GL.ONE];'],
  ['additive drawn as normal blend', 'return [srcRgb, GL.ONE, GL.ZERO, GL.ONE];', 'return [srcRgb, GL.ONE_MINUS_SRC_ALPHA, GL.ONE, GL.ONE_MINUS_SRC_ALPHA];'],
  ['normal blend alpha factor SRC_ALPHA', 'return [srcRgb, GL.ONE_MINUS_SRC_ALPHA, GL.ONE, GL.ONE_MINUS_SRC_ALPHA];', 'return [srcRgb, GL.ONE_MINUS_SRC_ALPHA, GL.SRC_ALPHA, GL.ONE_MINUS_SRC_ALPHA];'],
  ['layer not premultiplied', 'premultipliedAlpha: true', 'premultipliedAlpha: false'],
  ['shader angle sign', 'float r = radians(-uSpriteAngle);', 'float r = radians(uSpriteAngle);'],
];

// Writes the mutant to `dir`, or returns null when the anchor is missing or not unique.
function mutate(dir, list, [name, from, to]) {
  const at = source.indexOf(from);
  if (at < 0 || source.indexOf(from, at + 1) >= 0) return null;
  const file = join(dir, `${list.findIndex(m => m[0] === name)}.mjs`);
  writeFileSync(file, source.slice(0, at) + to + source.slice(at + from.length));
  return file;
}

function run(dir, mutant) {
  const name = mutant[0], file = mutate(dir, mutants, mutant);
  if (!file) return Promise.resolve({ name, code: -1, out: 'MUTANT_ANCHOR missing or ambiguous' });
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

/** One browser, one roBrowser reference; each mutant (and the unmutated module as control) is drawn on our page. */
export async function runPixelMutants() {
  const { compare, launchBrowser, pixelCase, renderCase } = await import('../tests/ops/fixtures/hat-effect-pixel-case.mjs');
  const c = pixelCase('unsaturated'), bound = 0.001;
  const dir = mkdtempSync(join(tmpdir(), 'hatfx-pixel-mutants-'));
  const browser = await launchBrowser();
  try {
    const reference = await renderCase(browser, c, fileURLToPath(new URL('../ops/ro-stack/dashboard/hat-effect-player.mjs', import.meta.url)));
    const judge = (name, rendered) => {
      const overRatio = Math.max(...rendered.ours.map((image, i) => compare(reference.ref[i], image).overRatio));
      return { name, overRatio, errors: rendered.errors.length, killed: rendered.errors.length > 0 || overRatio > bound };
    };
    const control = judge('control', reference);
    const results = [], toolErrors = reference.errors.slice();
    for (const mutant of pixelMutants) {
      const file = mutate(dir, pixelMutants, mutant);
      if (!file) { toolErrors.push(`${mutant[0]}: MUTANT_ANCHOR missing or ambiguous`); continue; }
      results.push(judge(mutant[0], await renderCase(browser, c, file, { ref: false })));
    }
    return { total: results.length, control, results, survived: results.filter(r => !r.killed).map(r => r.name), toolErrors };
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) console.log(JSON.stringify(process.argv[2] === '--pixels' ? await runPixelMutants() : await runMutants(), null, 1));
