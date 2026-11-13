import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeStr, decodeBmp } from './lib/odin-fx-codecs.mjs';
import { buildPack, collectRequests, functionPaths, sha256, outputPath, expandName } from './lib/odin-fx-pack.mjs';
import { loadSelectedTable, generate } from './generate-odin-fx-pack.mjs';
import { buildEffectTables, loadEffectSource } from './lib/rbl-effect-tables.mjs';
import { compileFunction } from 'node:vm';
import { execFileSync } from 'node:child_process';
import { openClient } from './lib/odin-fx-pack.mjs';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import sharp from 'sharp';

// STR v0x94, one texture and one 124-byte key (Loaders/Str.js).
export function strFixture() {
  const b = Buffer.alloc(36 + 4 + 128 + 4 + 124);
  b.write('STRM'); b.writeUInt32LE(0x94, 4); b.writeUInt32LE(60, 8);
  b.writeUInt32LE(30, 12); b.writeUInt32LE(1, 16);
  b.writeInt32LE(1, 36); b.write('test.tga', 40); b.writeInt32LE(1, 168);
  b.writeInt32LE(7, 172); b.writeUInt32LE(1, 176);
  for (let i = 0; i < 8; i++) { b.writeFloatLE(i + 1, 188 + i * 4); b.writeFloatLE(i + 9, 220 + i * 4); }
  b.writeFloatLE(1024, 264); b.writeFloatLE(255, 268);
  b.writeFloatLE(128, 272); b.writeFloatLE(64, 276); b.writeFloatLE(255, 280);
  b.writeUInt32LE(5, 284); b.writeUInt32LE(6, 288); b.writeUInt32LE(9, 292);
  return b;
}

void test('STR preserves RBL timing, quad, color and per-key blend factors', () => {
  const str = decodeStr(strFixture(), 'fire/');
  assert.equal(str.fps, 60); assert.equal(str.maxKey, 30);
  assert.deepEqual(str.layers[0].texname, ['data/texture/effect/fire/test.tga']);
  const key = str.layers[0].animations[0];
  assert.equal(key.frame, 7); assert.equal(key.angle, 360);
  assert.deepEqual(key.color, [1, Math.fround(128 / 255), Math.fround(64 / 255), 1]);
  assert.equal(key.srcalpha, 5); assert.equal(key.destalpha, 6); assert.equal(key.mtpreset, 9);
  assert.deepEqual(key.uv, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(key.xy, [9, 10, 11, 12, 13, 14, 15, 16]);
  assert.throws(() => decodeStr(Buffer.from('NOPE')), /STR/);
});

function bmpFixture() {
  const b = Buffer.alloc(62);
  b.write('BM'); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
  b.writeInt32LE(2, 18); b.writeInt32LE(1, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  b.set([231, 19, 231, 230, 20, 230], 54);
  return b;
}
function tgaFixture() {
  const b = Buffer.alloc(22); b[2] = 2; b.writeUInt16LE(1, 12); b.writeUInt16LE(1, 14);
  b[16] = 32; b[17] = 0x28; b.set([30, 20, 10, 128], 18); return b;
}
const table = () => {
  const source = loadSelectedTable();
  return { ...source, effects: Object.fromEntries(['0', '1', '12', '25', 'ef_coldbolt'].map(id => [id, source.effects[id]])) };
};
const client = () => ({ manifestSha256: 'a'.repeat(64), read(path) {
  if (path.includes('missing')) return null;
  const data = path.endsWith('.str') ? strFixture() : path.endsWith('.bmp') ? bmpFixture() : path.endsWith('.tga') ? tgaFixture() : Buffer.from('RIFFfixture');
  return { grf: 'data.grf', data };
} });

void test('BMP matches RBL strict magenta boundary and TGA PNG retains alpha', async () => {
  assert.deepEqual([...decodeBmp(bmpFixture()).rgba], [0, 0, 0, 0, 230, 20, 230, 255]);
  const t = { effects: { demo: [{ type: '3D', file: 'effect/key.bmp' }, { type: '3D', file: 'effect/alpha.tga' }] } };
  const pack = await buildPack(t, client());
  for (const bytes of pack.outputs.values()) assert.deepEqual([...bytes.subarray(0, 4)], [137, 80, 78, 71]);
  const decode = async name => [...await sharp(pack.outputs.get(name)).raw().toBuffer()];
  assert.deepEqual(await decode('texture/effect/key.bmp.png'), [0, 0, 0, 0, 230, 20, 230, 255]);
  assert.deepEqual(await decode('texture/effect/alpha.tga.png'), [10, 20, 30, 128]);
});

void test('five RBL effects preserve STR, 3D, CYLINDER, EF_HIT2 and percent-d assets', async () => {
  const t = table(), pack = await buildPack(t, client());
  // Independent oracle: EffectTable.js lines 457,487,986,1448,7274 in 00018f7.
  const cases = [
    ['0', '3D', 'file', 'effect/pok3.tga', 'texture/effect/pok3.tga.png'],
    ['1', '2D', 'wav', 'effect/ef_hit2', 'wav/effect/ef_hit2.wav'],
    ['12', 'CYLINDER', 'textureName', 'ring_yellow', 'texture/effect/ring_yellow.tga.png'],
    ['25', 'STR', 'file', 'firewall%d', 'texture/effect/firewall1.str.json'],
    ['ef_coldbolt', '3D', 'wav', 'effect/ef_icearrow%d', 'wav/effect/ef_icearrow3.wav'],
  ];
  for (const [id, type, field, value, path] of cases) {
    assert.equal(t.effects[id][0].type, type, id); assert.equal(t.effects[id][0][field], value, id);
    assert.ok(pack.outputs.has(path), `${id}: ${path}`);
    assert.ok(pack.record.files.find(f => f.path === path).refs.some(ref => ref.startsWith(`${id}/`)));
  }
  assert.equal(t.effects[0][0].duration, 300); assert.equal(t.effects[12][0].bottomSize, 1);
  assert.deepEqual(t.effects[25][0].rand, [1, 2]);
  assert.ok(pack.outputs.has('texture/effect/firewall2.str.json'));
  assert.ok(pack.outputs.has('texture/effect/test.tga.png'), 'STR texture traversal');
  const str = JSON.parse(pack.outputs.get('texture/effect/firewall1.str.json'));
  assert.equal(str.bindings[0].str.layers[0].animations[0].srcalpha, 5);
  assert.equal(str.bindings[0].str.layers[0].animations[0].destalpha, 6);
  for (const file of pack.record.files) {
    assert.equal(file.sha256, sha256(pack.outputs.get(file.path)));
    assert.equal(file.bytes, pack.outputs.get(file.path).length);
    assert.equal(file.grf, 'data.grf'); assert.equal(file.sourceSha256, sha256(client().read(file.sourceGrfPath).data));
  }
});

void test('pack is byte-identical twice and missing paths are complete and sorted', async () => {
  const t = { effects: { z: [{ wav: 'effect/missing-z' }], a: [{ wav: 'effect/missing-a' }, { type: 'STR', file: 'test' }] } };
  const first = await buildPack(t, client()), second = await buildPack(t, client());
  assert.deepEqual(first.record, second.record); assert.deepEqual(first.outputs, second.outputs);
  assert.equal(first.record.missingCount, 2);
  assert.deepEqual(first.record.missing.map(f => f.path), ['data/wav/effect/missing-a.wav', 'data/wav/effect/missing-z.wav']);
  assert.equal(first.record.fileCount, first.outputs.size);
  assert.equal(first.record.totalBytes, [...first.outputs.values()].reduce((n, b) => n + b.length, 0));
  const c = client(), original = c.read.bind(c);
  c.read = path => { const s = original(path); if (path.endsWith('.str')) s.data.writeFloatLE(NaN, 260); return s; };
  const nonfinite = await buildPack({ effects: { a: [{ type: 'STR', file: 'test' }] } }, c);
  assert.match(nonfinite.outputs.get('texture/effect/test.str.json').toString(), /"rblFloat": "NaN"/);
});

void test('closure retains approved scope, excludes unrelated effects and includes arrow SPR plus ACT', () => {
  const t = loadSelectedTable();
  assert.equal(t.scope.projectSkills, 348); assert.equal(t.scope.mobSkills, 286);
  assert.equal(t.scope.skillEffectCount, 362); // S16-B adds 33, 200, 201, 202, 215, 426, 444; G3 adds 6, 34, 54-59, 61, 68, 158, 331, 371, 372, 454 to odin-fx-scope.json; pin 00018f7 adds 0, 26, 31, stonecurse_sound, ef_arrow_shower_target and drops ef_arrow_shower_projectile
  assert.ok(!Object.hasOwn(t.effects, 'ef_abc_abyss_dagger'));
  assert.ok(t.undefinedEffects.includes('srcAID'), 'measurement variable is not invented into an effect');
  const { requests } = collectRequests(t);
  for (const ext of ['spr', 'act']) assert.ok(requests.has(`data/sprite/npc/skel_archer_arrow.${ext}`));
  assert.deepEqual(expandName('test%d', [1, 3]), ['test1', 'test2', 'test3']);
  assert.throws(() => expandName('test%d'), /Unbounded/);
  assert.equal(outputPath('data/texture/이팩트/A.TGA'), 'texture/%ec%9d%b4%ed%8c%a9%ed%8a%b8/a.tga.png');
  assert.throws(() => outputPath('data/../bad'), /Unsafe/);
});

void test('closure includes every Asura job branch from the pinned RBL selector', () => {
  const { text } = loadEffectSource();
  const evaluate = (source, bindings = {}) => compileFunction(source
    .replace(/^import .*$/gm, '').replace(/^export default /m, 'return '), Object.keys(bindings))(...Object.values(bindings));
  const SK = evaluate(text.SkillConst), JobId = evaluate(text.JobConst);
  const selected = loadSelectedTable();
  const closure = buildEffectTables(loadEffectSource(), [271], []);
  for (const [job, expected] of [[15, 328], [4016, 510]]) {
    const skills = evaluate(text.SkillEffect, { SK, JobId, EntityManager: { get: () => ({ _job: job }) } });
    assert.deepEqual(skills[271].effectId(123), [expected, 'quake'], `RBL job ${job}`);
    assert.ok(Object.hasOwn(selected.effects, String(expected)), `271 job ${job}: effect ${expected}`);
    assert.ok(!selected.undefinedEffects.includes(String(expected)));
    assert.ok(Object.hasOwn(closure.effects, String(expected)), `raw closure: job ${job}`);
  }
});

void test('closure rejects unresolved selectors instead of silently losing effects', () => {
  const source = { meta: {}, text: { ...loadEffectSource().text,
    SkillEffect: 'export default {271: {effectId: actor => lookup(actor)}};' } };
  for (const selector of ['actor => lookup(actor)', 'actor => [328, lookup(actor)]',
    'actor => { if (actor) return 328; }', 'actor => []',
    `actor => ${'['.repeat(34)}328${']'.repeat(34)}`]) {
    source.text.SkillEffect = `export default {271: {effectId: ${selector}}};`;
    assert.throws(() => buildEffectTables(source, [271], []), /Unresolved.*271.*effectId/);
  }
  source.text.SkillEffect = 'export default {271: {effectId: actor => actor ? [328, "quake"] : [510, "quake"]}};';
  const resolved = buildEffectTables(source, [271], []);
  assert.ok(Object.hasOwn(resolved.effects, '328'));
  assert.ok(Object.hasOwn(resolved.effects, '510'));
});

void test('public MANIFEST root matching normalizes case before filtering', { timeout: 30000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'odin-fx-case-'));
  try {
    const paths = ['data/texture/effect/lens1.tga', 'Data/Texture/Effect/lens1.tga', 'DATA/WAV/effect/ef_hit2.wav'];
    writeFileSync(join(root, 'MANIFEST.csv'), 'raw,path,safe,source,size,sha,a,b,c,winner\n' +
      paths.map(path => `x,${path},${path},data.grf,1,hash,,,,1`).join('\n') + '\n' +
      'x,database/ignored.tga,ignored,data.grf,1,hash,,,,1\n');
    const client = await openClient(root);
    assert.deepEqual([...client.entries.keys()], ['data/texture/effect/lens1.tga', 'data/wav/effect/ef_hit2.wav']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

void test('public byte-exact metadata survives autocrlf checkout filters', { timeout: 30000 }, () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const paths = ['docs/project-control/odin-fx-v1-private-assets.json',
    'docs/project-control/odin-damage-v1-private-assets.json', 'public/ro/client/damage/provenance.json',
    'public/ro/client/damage/manifest.json', 'scripts/fixtures/odin-fx-mob-skills.json',
    'scripts/fixtures/odin-fx-scope.json', 'scripts/fixtures/rbl-fx-00018f7/SOURCE.json',
    'ops/ro-stack/dashboard/effect-table.generated.mjs'];
  for (const path of paths) {
    const git = args => execFileSync('git', ['-C', root, ...args], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    const blob = git(['show', `HEAD:${path}`]);
    for (const autocrlf of ['true', 'false'])
      assert.ok(git(['-c', `core.autocrlf=${autocrlf}`, 'cat-file', '--filters', `--path=${path}`, `HEAD:${path}`]).equals(blob), path);
  }
});

void test('closure relative spriteName and shadowTexture retain SPR and ACT dependencies', async () => {
  // ThreeDEffect.js:440-441 binds spriteName beneath data/sprite/이팩트.
  const selected = loadSelectedTable();
  assert.ok(selected.effects['22'].some(row => row.spriteName === 'sight'));
  assert.ok(selected.effects['ef_spear_projectile'].some(row => row.spriteName === '창'));
  const { requests } = collectRequests(selected);
  for (const name of ['sight', 'fireball', 'particle6', 'particle3', '창'])
    for (const extension of ['spr', 'act']) assert.ok(requests.has(`data/sprite/이팩트/${name}.${extension}`), `${name}.${extension}`);
  assert.ok(selected.effects['22'].some(row => row.shadowTexture === true));
  for (const extension of ['spr', 'act']) assert.ok(requests.has(`data/sprite/shadow.${extension}`));
  const pack = await buildPack({ effects: { sample: [{ type: '3D', spriteName: 'sight' },
    { type: '3D', shadowTexture: true, spriteName: 'must-not-override-shadow' }] } }, client());
  assert.equal(pack.record.fileCount, 4);
  for (const base of ['data/sprite/이팩트/sight', 'data/sprite/shadow']) for (const extension of ['spr', 'act']) {
    const path = outputPath(`${base}.${extension}`);
    assert.deepEqual(pack.outputs.get(path), Buffer.from('RIFFfixture'));
    assert.equal(pack.record.files.find(f => f.path === path).sourceGrfPath, `${base}.${extension}`);
  }
});

void test('FUNC assets cover literal paths, constructor texture parameters and bounded random names', () => {
  const paths = functionPaths(`const gems = ['red', 'blue']; const n = new Array(8); n[i] = Math.round(Math.random()*2)+1;
    const a = 'data/texture/effect/' + gems[Math.round(Math.random())] + '.bmp';
    const b = 'data/texture/effect/spell_0' + n[i] + '.bmp'; new MagicRing(x,1,2,3,'ring_jadu',0);`);
  assert.deepEqual(paths, ['data/texture/effect/blue.bmp', 'data/texture/effect/red.bmp',
    'data/texture/effect/ring_jadu.tga', 'data/texture/effect/spell_01.bmp', 'data/texture/effect/spell_02.bmp', 'data/texture/effect/spell_03.bmp']);
  const { requests } = collectRequests(loadSelectedTable());
  for (const name of ['aaa copy.bmp', 'spiderweb.tga', 'spell_01.bmp', 'spell_08.bmp', 'ring_jadu.tga'])
    assert.ok(requests.has(`data/texture/effect/${name}`), name);
});

void test('public generator validates GRF bytes, checks all outputs, rejects overwrites and repeats deterministically', { timeout: 60000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'odin-fx-'));
  try {
    const raw = join(root, 'client/extract/raw/data/data/texture/effect'); mkdirSync(raw, { recursive: true });
    const bytes = tgaFixture(); writeFileSync(join(raw, 'lens1.tga'), bytes);
    const manifest = join(root, 'client/MANIFEST.csv');
    writeFileSync(manifest, `raw,path,safe,source,size,sha,a,b,c,winner\nx,data\\texture\\effect\\lens1.tga,data\\texture\\effect\\lens1.tga,data.grf,${bytes.length},${sha256(bytes)},,,,1\n`);
    const options = { mode: '--write', clientRoot: join(root, 'client'), stage: join(root, 'stage'), repository: join(root, 'repo') };
    const first = await generate(options), second = await generate(options);
    assert.deepEqual(first, second); assert.equal(first.fileCount, 1);
    await generate({ ...options, mode: '--check' });
    const target = join(root, 'stage/public/ro/client/fx/texture/effect/lens1.tga.png');
    writeFileSync(target, 'drift');
    await assert.rejects(generate({ ...options, mode: '--check' }), /DRIFT/);
    await assert.rejects(generate(options), /collision/);
    writeFileSync(join(raw, 'lens1.tga'), 'corrupt');
    await assert.rejects(generate(options), /MANIFEST mismatch/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

void test('FX mutations die through registerHooks including deleted call lines', { timeout: 180000 }, () => {
  const mutations = [
    ['blend src', 'odin-fx-codecs.mjs', 'srcalpha: u32()', 'srcalpha: (u32(), 0)'],
    ['blend dst', 'odin-fx-codecs.mjs', 'destalpha: u32()', 'destalpha: (u32(), 0)'],
    ['quad UV', 'odin-fx-codecs.mjs', 'uv: floats(8)', 'uv: floats(8).map(() => 0)'],
    ['magenta boundary', 'odin-fx-codecs.mjs', 'r > 230 && g < 20 && b > 230', 'r > 245 && g < 12 && b > 245'],
    ['percent range', 'odin-fx-pack.mjs', 'rand[1] - rand[0] + 1', 'rand[1] - rand[0]'],
    ['delete STR texture add call line', 'odin-fx-pack.mjs', '      for (const layer of str.layers) for (const path of layer.texname) add(path, `${req.path}:STR`);', ''],
    ['delete PNG encode call line', 'odin-fx-pack.mjs', '      data = await sharp(image.rgba, { raw: { ...dimensions, channels: 4 } }).png().toBuffer();', ''],
    ['delete WAV add call line', 'odin-fx-pack.mjs', '    for (const name of node.wav ? expand(node.wav) : []) add(`data/wav/${name}.wav`, ref);', ''],
    ['delete missing push call', 'odin-fx-pack.mjs', "missing.push({ path, refs: [...req.refs].sort(compare), reason: 'not-in-client-grf-manifest' });", ''],
    ['delete FUNC module asset call', 'odin-fx-pack.mjs', '        for (const path of modulePaths.get(name)) literal(path, `${ref}:FUNC:${name}`);', ''],
    ['source hash', 'odin-fx-pack.mjs', 'sourceSha256: sha256(source.data)', "sourceSha256: '0'.repeat(64)"],
    ['delete relative sprite pair call', 'odin-fx-pack.mjs', '      for (const name of expand(node.spriteName)) sprite(`data/sprite/이팩트/${name}`, ref);', ''],
    ['delete shadow sprite pair call', 'odin-fx-pack.mjs', "      sprite('data/sprite/shadow', ref);", ''],
    ['delete selector expansion call line', 'rbl-effect-tables.mjs', "      if (typeof value === 'function') effects.splice(0, 1, ...selectorEffects(value, id, key));", ''],
    ['delete champion branch', 'rbl-effect-tables.mjs', '...alternatives(node.whenTrue, depth + 1),', ''],
    ['delete monk branch', 'rbl-effect-tables.mjs', '...alternatives(node.whenFalse, depth + 1),', ''],
    ['selector silently unresolved', 'rbl-effect-tables.mjs', '    return unresolved();', '    return [];'],
    ['delete manifest normalization call', 'odin-fx-pack.mjs', "const key = normalize(c[1] ?? '');", "const key = c[1] ?? '';"],
  ];
  for (const [name, file, from, to] of mutations) {
    const url = new URL(`./lib/${file}`, import.meta.url);
    const source = readFileSync(url, 'utf8');
    assert.equal(source.split(from).length, 2, `unique mutation anchor: ${name}`);
    const hook = `import {registerHooks} from 'node:module'; registerHooks({load(url, context, nextLoad) {
      const r = nextLoad(url, context); if (url !== ${JSON.stringify(url.href)}) return r;
      console.error('MUTATION_APPLIED'); return {...r, source: ${JSON.stringify(source.replace(from, to))}};
    }});`;
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(process.execPath, ['--max-old-space-size=768', '--import', `data:text/javascript,${encodeURIComponent(hook)}`,
      '--test', '--test-isolation=none', '--test-timeout=30000', '--test-name-pattern=^(STR |BMP |five |pack |closure |FUNC |public )', fileURLToPath(import.meta.url)],
    { env, encoding: 'utf8', timeout: 45000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    assert.ifError(result.error); assert.match(result.stdout + result.stderr, /MUTATION_APPLIED/);
    assert.equal(result.status, 1, `${name}: ${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, /ERR_ASSERTION/, `${name}: assertion kill, not a tool or syntax error`);
    assert.doesNotMatch(result.stdout + result.stderr, /SyntaxError|ReferenceError|ERR_MODULE_NOT_FOUND|ERR_TEST_TIMEOUT/);
    console.log(`KILLED ${name}`);
  }
});
