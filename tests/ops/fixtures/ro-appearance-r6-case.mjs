import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { brotliCompressSync, constants } from 'node:zlib';
import { buildAppearance, makePack, sha256, GROUPS } from '../../../scripts/lib/ro-appearance-pack.mjs';
import { assembleShards } from '../../../scripts/lib/ro-appearance-shards.mjs';
import { readAppearance } from '../../../scripts/lib/ro-appearance-consumer.mjs';
import { input } from './ro-appearance-r3-dir-case.mjs';
const client = sha256('r6 original public fixture');
const enc = bytes => brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length;
export function hugeInput() {
  const data = input(), parts = [Buffer.from([83,80,1,2,0,0,9,0])]; let seed = 1931;
  for (let n = 0; n < 9; n++) {
    const size = n === 7 ? 400 : 40, h = Buffer.alloc(4); h.writeUInt16LE(size); h.writeUInt16LE(size, 2);
    const pixels = Buffer.alloc(size * size * 4);
    for (let p = 0; p < pixels.length; p++) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; pixels[p] = seed & 255; }
    parts.push(h, pixels);
  }
  return { act: data.act, spr: Buffer.concat(parts) };
}
function expected(data, key) {
  return { key, directions: Object.keys(GROUPS).flatMap(group => Array.from({ length: 8 }, (_, dir) => ({ group, dir, enc: enc(makePack(data.spr, data.act, [group], undefined, dir).bytes) }))) };
}
export async function deferredCase() {
  const dir = mkdtempSync(join(tmpdir(), 'r6-deferred-'));
  try {
    const data = hugeInput(), bad = { kind: 'head', id: 1, sex: 'male', key: 'head:1:male', ...data };
    const diagnostic = expected(data, bad.key); assert(diagnostic.directions.some(r => r.enc > 524288));
    const empty = join(dir, 'no-partial-store');
    const only = buildAppearance({ out: empty, client, assets: [bad], deferIndexes: true, deferOversize: true });
    assert.deepEqual(only.oversizeDeferred, [diagnostic]);
    assert.deepEqual(only.shards, []); assert.deepEqual(only.sources, []); assert.deepEqual(only.missing, []);
    assert.deepEqual(only.exceptions, []); assert.deepEqual(only.splits, { packs: 0, groups: 0, directions: 0 });
    assert.equal(only.state.files, 0); assert.equal(existsSync(empty), false, 'deferred view writes no part, even a valid early direction');
    const valid = input(), out = join(dir, 'mixed');
    const assets = [bad, { ...bad, sex: 'female', key: 'head:1:female', ...valid }, { ...bad, id: 2, key: 'head:2:male', ...valid }];
    const part = buildAppearance({ out, client, assets, deferIndexes: true, deferOversize: true });
    assert.deepEqual(part.oversizeDeferred, [diagnostic]); assert.deepEqual(part.missing, []);
    const assembled = assembleShards({ out, client, parts: [part] }), loaded = await readAppearance(out, assembled.rootRel);
    const shard = [...loaded.shards.values()][0];
    assert.equal(shard.entries['1'].male, undefined); assert(shard.entries['1'].female); assert(shard.entries['2'].male);
    const validOnly = buildAppearance({ out: join(dir, 'control'), client, assets: assets.slice(1), deferOversize: true });
    assert.equal(assembled.rootRel, validOnly.rootRel, 'no unreferenced deferred objects in assetSet');
    assert.equal(assembled.state.files, readdirSync(out, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).length);
    assert.equal(buildAppearance({ out, client, assets, deferIndexes: true, deferOversize: true }).state.written, 0);
    assert.throws(() => buildAppearance({ out: join(dir, 'strict'), client, assets: [bad] }), /CAP_EXCEEDED encoded object/);
    assert.equal(existsSync(join(dir, 'strict')), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
export async function cliCase() {
  const dir = mkdtempSync(join(tmpdir(), 'r6-cli-'));
  try {
    const raw = join(dir, 'raw'), data = hugeInput(), valid = input(), files = {};
    mkdirSync(join(raw, 'data'), { recursive: true });
    for (const [name, bytes] of Object.entries({ 'bad.spr': data.spr, 'bad.act': data.act, 'good.spr': valid.spr, 'good.act': valid.act })) {
      writeFileSync(join(raw, 'data', name), bytes); files[name] = { variants: [{ source: 'data.grf', safePath: name, sha256: sha256(bytes) }] };
    }
    const inv = { files, categories: { body: { records: [] }, hair: { records: [] }, robe: { records: [] }, head: { records: [
      { view: 1, sex: 'male', complete: true, files: ['bad.spr', 'bad.act'] },
      { view: 2, sex: 'male', complete: true, files: ['good.spr', 'good.act'] },
    ] } } };
    const inventory = join(dir, 'inventory.json'); writeFileSync(inventory, JSON.stringify(inv));
    const cli = fileURLToPath(new URL('../../../scripts/build-ro-appearance.mjs', import.meta.url)), out = join(dir, 'generation');
    const run = extra => {
      const r = spawnSync(process.execPath, ['--max-old-space-size=512', cli, '--inventory', inventory, '--out', out, ...extra], { encoding: 'utf8', timeout: 60000 });
      if (r.stderr) process.stderr.write(r.stderr);
      assert.equal(r.error, undefined); assert.equal(r.signal, null); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout);
    };
    const wanted = [expected(data, 'head:1:male')];
    const first = run(['--raw', raw, '--shard', 'head:1-1']); assert.deepEqual(first.oversizeDeferred, wanted); assert.equal(first.files, 0);
    const checkpoint = JSON.parse(readFileSync(join(out, 'checkpoints/head_1-1.json'))); assert.deepEqual(checkpoint.oversizeDeferred, wanted);
    assert.equal(existsSync(join(out, 'store')), false);
    run(['--raw', raw, '--shard', 'head:2-2']);
    const assembled = run(['--assemble', 'true']); assert.deepEqual(assembled.oversizeDeferred, wanted);
    assert.deepEqual(JSON.parse(readFileSync(join(out, 'generation.json'))).oversizeDeferred, wanted);
    const loaded = await readAppearance(join(out, 'store'), assembled.rootRel);
    assert.equal([...loaded.shards.values()][0].entries['1'], undefined); assert([...loaded.shards.values()][0].entries['2']);
    const repeated = run(['--raw', raw, '--shard', 'head:1-1']); assert.equal(repeated.written, 0); assert.deepEqual(repeated.oversizeDeferred, wanted);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await (process.argv[2] === 'cli' ? cliCase : deferredCase)(); console.log('R6_BASELINE_PASS ' + (process.argv[2] ?? 'deferred'));
}
