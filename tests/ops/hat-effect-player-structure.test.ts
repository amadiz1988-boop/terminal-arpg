// G8L-211 W1 (PLAN §4 layer 2): the hat-effect player issues the same draws as roBrowserLegacy's StrEffect at 43c73a22.
// The pinned StrEffect runs unmodified in a Node child (tests/ops/fixtures/hat-effect-robrowser-oracle.mjs) on original STR
// fixtures; our module gets the same STR through the W0 packer (strToRfx -> parseRfx, RFX1) and is driven with the same ticks (0..2 x maxKey every 1/60 s).
import { beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sampleTicks, strBytes, structureCases } from './fixtures/hat-effect-str-case.mjs';
import { parseRfx, strToRfx } from '../../scripts/lib/ro-hateffect-str.mjs';

const playerPath = process.env.HATFX_PLAYER_MODULE ?? fileURLToPath(new URL('../../ops/ro-stack/dashboard/hat-effect-player.mjs', import.meta.url));
const oracle = fileURLToPath(new URL('./fixtures/hat-effect-robrowser-oracle.mjs', import.meta.url));
const vendor = new URL('../../third_party/robrowserlegacy/', import.meta.url);
const START = 12345.5;
const TOLERANCE = 1e-5;
const cases = structureCases();

// `git ls-tree 43c73a2235919acb26cdc383827c372b024bee82` of https://github.com/MrAntares/roBrowserLegacy.
const PINNED_BLOBS: Record<string, string> = {
  LICENSE: 'ff98f05a3fccb2d0a4c7f788ecffb3585b43eb6a',
  'src/Loaders/Str.js': 'bedfc2c287537116107bac89e1b7f7aded1d5bef',
  'src/Renderer/Effects/StrEffect.fs': 'c25cbb1dcf778f8a5910c7b6e29673db3f1fc135',
  'src/Renderer/Effects/StrEffect.js': 'a029e54d7f2689a8993da5e452eb1d918ac1a9af',
  'src/Renderer/Effects/StrEffect.vs': '31dab2acd05b505673239e22590d88ed7da4e2a2',
  'src/Utils/BinaryReader.js': 'b3cb4b1774e36966f7d65c14c0d5de526a872a08',
  'src/Utils/Struct.js': 'af46404b2c1196b69aab0cfed0132f27d1d56231',
  'src/Utils/Texture.js': 'e41054aa1a6696839ec8f097f0eeaf2ec6080cf1',
  'src/Utils/WebGL.js': '1dd05c203d18f23d8df98773d091a4676fa5a505',
};
// .gitattributes keeps these bytes as committed upstream (-text), so the git blob id is computed on the file as is.
const blobId = (bytes: Buffer) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

type Draw = Record<string, unknown>;
let player: { HatEffect: new (str: unknown, o: object) => { frame(t: number): Draw[]; startTick: number }; strFromRfx(m: unknown): unknown; D3DBLEND: Record<number, number> };
let reference: Array<Array<{ tick: number; startTick: number; draws: Draw[] }>>;

beforeAll(async () => {
  player = await import(pathToFileURL(playerPath).href);
  const input = JSON.stringify({ cases: cases.map(c => ({ str: strBytes(c).toString('base64'), startTick: START, xOffset: c.xOffset, yOffset: c.yOffset,
    xSize: c.xSize, ySize: c.ySize, ticks: sampleTicks(c, START) })) });
  const run = spawnSync(process.execPath, ['--max-old-space-size=512', oracle], { input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 60_000 });
  if (run.status !== 0) throw new Error(`oracle failed: ${run.stderr}`);
  reference = JSON.parse(run.stdout);
}, 90_000);

// Our draw in the oracle's terms: bound material, uniform values, blendFunc arguments. JSON turns NaN into null on both sides.
function asOracle(draw: Draw) {
  const d = draw as { layer: number; material: number; cornerX: Float32Array; cornerY: Float32Array; offset: Float32Array; verticalBase: number;
    angle: number; color: Float32Array; src: number; dst: number };
  return JSON.parse(JSON.stringify({ material: { layer: d.layer, tex: d.material }, cornerX: [...d.cornerX], cornerY: [...d.cornerY], offset: [...d.offset],
    verticalBase: d.verticalBase, angle: d.angle, color: [...d.color], blend: [player.D3DBLEND[d.src] ?? null, player.D3DBLEND[d.dst] ?? null] }));
}

function differences(expected: unknown, actual: unknown, path: string, out: string[]) {
  if (typeof expected === 'number' && typeof actual === 'number') {
    if (!(Math.abs(expected - actual) <= TOLERANCE)) out.push(`${path}: roBrowser ${expected} ours ${actual}`);
  } else if (expected && typeof expected === 'object' && actual && typeof actual === 'object') {
    const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
    for (const k of keys) differences((expected as Record<string, unknown>)[k], (actual as Record<string, unknown>)[k], `${path}.${k}`, out);
  } else if (expected !== actual) out.push(`${path}: roBrowser ${JSON.stringify(expected)} ours ${JSON.stringify(actual)}`);
}

describe('hat-effect player vs roBrowserLegacy StrEffect (43c73a22)', () => {
  it('runs the pinned roBrowser files byte for byte', () => {
    const actual = Object.fromEntries(Object.keys(PINNED_BLOBS).map(p => [p, blobId(readFileSync(new URL(p, vendor)))]));
    expect(actual).toEqual(PINNED_BLOBS);
  });

  it.each(cases.map((c, i) => [c.name, i] as const))('%s: same draws and clock at every sampled tick', (_name, index) => {
    const c = cases[index];
    const effect = new player.HatEffect(player.strFromRfx(parseRfx(strToRfx(strBytes(c)))), { startTick: START, xOffset: c.xOffset, yOffset: c.yOffset, xSize: c.xSize, ySize: c.ySize });
    const frames = reference[index];
    const mismatches: string[] = [];
    let draws = 0;
    for (const frame of frames) {
      const ours = effect.frame(frame.tick).map(asOracle);
      draws += frame.draws.length;
      const expected = frame.draws.map(({ position: _position, ...rest }) => rest);
      differences({ startTick: frame.startTick, draws: expected }, { startTick: effect.startTick, draws: ours }, `tick ${frame.tick}`, mismatches);
      if (mismatches.length > 20) break;
    }
    expect(mismatches).toEqual([]);
    expect(frames.length).toBeGreaterThan(4);
    expect(draws).toBeGreaterThan(0);
  });
});
