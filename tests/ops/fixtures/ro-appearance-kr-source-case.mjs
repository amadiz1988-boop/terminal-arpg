// Second client root (kRO): fills only paths the primary (TW) root lacks, never overrides, provenance records the origin.
// Original-client reader order (DATA.INI: lower index wins; a path found in an earlier source is not replaced by a later one).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture } from '../../../scripts/lib/ro-appearance-contract-case.mjs';
import * as producer from '../../../scripts/lib/ro-appearance-pack.mjs';
import * as consumer from '../../../scripts/lib/ro-appearance-consumer.mjs';
import { chooseVariant, variantFile, sourceRecord } from '../../../scripts/lib/ro-appearance-source.mjs';

async function temporary(run) { const dir = mkdtempSync(join(tmpdir(), 'kr-source-')); try { return await run(dir); } finally { rmSync(dir, { recursive: true, force: true }); } }
const cli = fileURLToPath(new URL('../../../scripts/build-ro-appearance.mjs', import.meta.url));
const oracle = fileURLToPath(new URL('../../../scripts/lib/ro-client-image.mjs', import.meta.url));
// execArgv carries the in-memory mutation hook (--import) into the CLI child.
const run = (args, expectFail = false) => {
  const r = spawnSync(process.execPath, [...process.execArgv, '--max-old-space-size=512', cli, ...args], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.error, undefined);
  if (r.stderr.includes('MUTATION_APPLIED')) console.error('MUTATION_APPLIED');
  if (expectFail) { assert.notEqual(r.status, 0); return r.stderr; }
  assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout);
};

// Public selection rule: primary origin first whatever the inventory order; second root only when no primary variant exists.
export function precedenceCase() {
  const primary = { source: 'data.grf', safePath: 'data\\a.spr', sha256: 'p' }, kr = { source: 'data.grf', safePath: 'data/a.spr', sha256: 'k', origin: 'kr' };
  assert.equal(chooseVariant('a', { variants: [primary, kr] }), primary);
  assert.equal(chooseVariant('a', { variants: [kr, primary] }), primary, 'second root listed first must still lose');
  assert.equal(chooseVariant('a', { variants: [kr] }), kr);
  const older = { ...primary, source: 'data0.grf' };
  assert.equal(chooseVariant('a', { variants: [primary, older, kr] }), primary, 'declared order inside one origin is kept');
  assert.throws(() => chooseVariant('a', { variants: [{ ...kr, origin: 'jp' }] }), /Unknown source origin/);
  assert.throws(() => chooseVariant('a', { variants: [] }), /no variants/);
  assert.deepEqual(sourceRecord('a', kr), { path: 'a', origin: 'kr', source: 'data.grf', safePath: 'data/a.spr', sha256: 'k' });
  assert.equal(sourceRecord('a', primary).origin, 'primary');
  assert.equal(variantFile({ raw: '/r', rawKr: '/k' }, 'a', kr), join('/k', 'data', 'a.spr'));
  assert.equal(variantFile({ raw: '/r', rawKr: '/k' }, 'a', primary), join('/r', 'data', 'data', 'a.spr'));
  assert.throws(() => variantFile({ raw: '/r' }, 'a', kr), /--raw-kr required/);
}

export async function cliCase() {
  return temporary(async dir => {
    const raw = join(dir, 'raw'), rawKr = join(dir, 'rawkr'), out = join(dir, 'out');
    mkdirSync(join(raw, 'fixture'), { recursive: true }); mkdirSync(join(rawKr, 'data'), { recursive: true });
    const data = fixture(), pal = Buffer.from(data.spr.subarray(-1024)); pal[4] ^= 37;
    const garbage = Buffer.from('kr copy must never be read when the primary root has the path');
    const files = {}, put = (root, rel, bytes) => { writeFileSync(join(root, rel), bytes); return producer.sha256(bytes); };
    const variant = (source, safePath, sha256, origin) => ({ source, safePath, sha256, ...(origin ? { origin } : {}) });
    // style 1: primary only. style 2: kr only (spr/act/pal). style 3: both; kr listed first and with different bytes.
    for (const [name, bytes] of [['h1.spr', data.spr], ['h1.act', data.act], ['h3.spr', data.spr], ['h3.act', data.act]]) files[name] = { variants: [variant('fixture.grf', name, put(join(raw, 'fixture'), name, bytes))] };
    for (const [name, bytes] of [['h2.spr', data.spr], ['h2.act', data.act], ['h2_1.pal', pal]]) files[name] = { variants: [variant('data.grf', 'data/' + name, put(join(rawKr, 'data'), name, bytes), 'kr')] };
    for (const name of ['h3.spr', 'h3.act']) files[name].variants.unshift(variant('data.grf', 'data/k_' + name, put(join(rawKr, 'data'), 'k_' + name, garbage), 'kr'));
    const record = (style, names) => ({ style, sex: 'male', complete: true, files: names });
    const inventory = { files, hairMap: { male: [0, 1, 2, 3], female: [0, 1, 2, 3] },
      categories: { head: { records: [] }, robe: { records: [] }, body: { records: [] },
        hair: { records: [record(1, ['h1.spr', 'h1.act']), record(2, ['h2.spr', 'h2.act']), record(3, ['h3.spr', 'h3.act'])] } },
      paletteCounts: { hair: [{ style: 2, sex: 'male', colors: [0, 1], externalPalFiles: ['h2_1.pal'] }], body: [] } };
    const inv = join(dir, 'inventory.json'); writeFileSync(inv, JSON.stringify(inventory));
    const base = ['--inventory', inv, '--out', out];
    // second root absent: the kr-only style cannot be read, and the error names the missing option
    assert.match(run([...base, '--raw', raw, '--shard', 'hair:1-3'], true), /--raw-kr required/);
    const built = run([...base, '--raw', raw, '--raw-kr', rawKr, '--shard', 'hair:1-3']);
    assert.equal(built.missing, 0); assert.equal(built.selectedAssets, 4);
    const part = JSON.parse(readFileSync(join(out, 'checkpoints', 'hair_1-3.json'), 'utf8'));
    assert.deepEqual(part.sourceOrigins, [['h1.act', 'primary'], ['h1.spr', 'primary'], ['h2.act', 'kr'], ['h2.spr', 'kr'], ['h2_1.pal', 'kr'], ['h3.act', 'primary'], ['h3.spr', 'primary']]);
    assert.deepEqual(part.sourceHashes.find(([p]) => p === 'h3.spr'), ['h3.spr', producer.sha256(data.spr)], 'overlapping path keeps the primary bytes');
    const assembled = run([...base, '--assemble', 'true']);
    assert.deepEqual(assembled.sourceOrigins, { primary: 4, kr: 3 });
    await consumer.readAppearance(join(out, 'store'), assembled.rootRel);
    // tampered second-root bytes are caught by the inventory SHA
    writeFileSync(join(rawKr, 'data', 'h2.spr'), garbage);
    assert.match(run([...base, '--raw', raw, '--raw-kr', rawKr, '--shard', 'hair:2-2'], true), /SHA256 mismatch h2\.spr/);
    writeFileSync(join(rawKr, 'data', 'h2.spr'), data.spr);
    // acceptance CLI: build report carries the origin of every source
    const selection = join(dir, 'selection.json'); writeFileSync(selection, JSON.stringify({ hair: { ids: [1, 2, 3], sexes: ['male'], colors: [0, 1] } }));
    const accepted = run(['--inventory', inv, '--raw', raw, '--raw-kr', rawKr, '--selection', selection, '--oracle', oracle, '--out', join(dir, 'acceptance')]);
    assert.equal(accepted.assets, 4); assert.equal(accepted.deterministic, true);
    const report = JSON.parse(readFileSync(join(dir, 'acceptance', 'build-report.json'), 'utf8'));
    const origin = Object.fromEntries(report.sources.map(s => [s.path, s.origin]));
    assert.equal(origin['h1.spr'], 'primary'); assert.equal(origin['h2.spr'], 'kr'); assert.equal(origin['h2_1.pal'], 'kr'); assert.equal(origin['h3.act'], 'primary');
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { const mode = process.argv[2]; await ({ precedence: precedenceCase, cli: cliCase }[mode])(); console.log('KR_SOURCE_CASE_PASS ' + mode); }
