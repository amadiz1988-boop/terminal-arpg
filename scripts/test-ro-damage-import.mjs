// Offline CLI contract; SPR fixtures are independently encoded from the Gravity
// format (RBL Loaders/Sprite.js:49-79, 108-168), never decoded to build the oracle.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const importer = fileURLToPath(new URL('./import-ro-damage-assets.mjs', import.meta.url));
const runtime = 'public/ro/client/damage';
const recordPath = 'docs/project-control/odin-damage-v1-private-assets.json';
const scratch = process.env.RO_DAMAGE_TEST_TMP ?? (process.platform === 'win32'
  ? 'E:/codex-task-data/g211-odin-fx-assets' : tmpdir());
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const palette = [[7, 11, 13, 0], [200, 100, 40, 255], [30, 80, 150, 255], [80, 60, 220, 255]];
const indexed = (indices) => ({ width: 2, height: 2, indices, rgba: Buffer.from(indices.flatMap((i) => palette[i])) });
const direct = (seed) => ({ width: 2, height: 2, rgba: Buffer.from([
  seed, 21, 33, 64, 40, seed, 66, 128, 70, 81, seed, 192, 100, 111, 122, 255,
]) });
const digits = Array.from({ length: 10 }, () => indexed([1, 0, 2, 3]));
const messages = [indexed([0, 1, 2, 3]), indexed([1, 2, 3, 0]), indexed([2, 3, 0, 1]),
  indexed([1, 0, 2, 3]), indexed([3, 2, 1, 0]), direct(91), direct(141)];
const blues = [indexed([3, 1, 2, 0]), indexed([2, 0, 3, 1]), direct(51), direct(201)];

function spr(frames) {
  const count = frames.filter((frame) => frame.indices).length;
  const header = Buffer.from([83, 80, 1, 2, count, 0, frames.length - count, 0]); // SPR 2.1
  const chunks = [header];
  for (const frame of frames) {
    const dimensions = Buffer.from([frame.width, 0, frame.height, 0]);
    if (frame.indices) {
      // RLE transparent run of one pixel is encoded as 0,1.
      const encoded = Buffer.from(frame.indices.flatMap((value) => value ? [value] : [0, 1]));
      chunks.push(dimensions, Buffer.from([encoded.length, 0]), encoded);
    } else {
      const encoded = [];
      for (let y = frame.height - 1; y >= 0; y -= 1) {
        for (let x = 0; x < frame.width; x += 1) {
          const offset = (y * frame.width + x) * 4;
          const [r, g, b, a] = frame.rgba.subarray(offset, offset + 4);
          encoded.push(a, b, g, r);
        }
      }
      chunks.push(dimensions, Buffer.from(encoded));
    }
  }
  const colors = Buffer.alloc(1024);
  palette.forEach((color, i) => colors.set(color, i * 4));
  return Buffer.concat([...chunks, colors]);
}

function put(root, path, bytes) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes);
}
function fixture(root, omit = []) {
  const tga = Buffer.alloc(22);
  tga[2] = 2; tga[12] = 1; tga[14] = 1; tga[16] = 32; tga[17] = 0x28;
  tga.set([33, 22, 11, 120], 18);
  const sources = new Map([
    ['data/sprite/이팩트/숫자.spr', spr([...digits, direct(211)])],
    ['data/sprite/이팩트/msg.spr', spr(messages)],
    ['data/sprite/이팩트/bluemsg.spr', spr(blues)],
    ['data/texture/effect/lens1.tga', tga],
    ['data/texture/effect/lens2.tga', tga],
    ['data/wav/effect/ef_hit2.wav', Buffer.from('RIFFsynthetic-WAVE-data')],
  ]);
  for (const path of omit) sources.delete(path);
  for (const [path, bytes] of sources) put(root, path, bytes);
  return sources;
}
function run(cwd, source, stage, hook = '', full = false) {
  const args = ['--max-old-space-size=2048'];
  if (hook) args.push('--import', 'data:text/javascript,' + encodeURIComponent(hook));
  args.push(importer);
  if (stage) args.push('--stage', stage);
  const child = spawnSync(process.execPath, args, {
    cwd, encoding: 'utf8', timeout: 30000, windowsHide: true, maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, NODE_OPTIONS: '', RO_CLIENT_FULL: full ? source : '',
      RO_DAMAGE_EXTRACTED_ROOT: full ? '' : source, RO_CLIENT_DIR: join(cwd, 'no-client'), GRFCL_EXE: '' },
  });
  assert.equal(child.error, undefined);
  return { ...child, text: child.stdout + child.stderr };
}
const json = (root, path) => JSON.parse(readFileSync(join(root, path), 'utf8'));
function snapshot(root) {
  if (!existsSync(root)) return {};
  return Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile()).map((entry) => {
      const absolute = join(entry.parentPath, entry.name);
      return [absolute, digest(readFileSync(absolute))];
    }).sort(([a], [b]) => a.localeCompare(b)));
}
async function pixels(root, name, expected, width = 2, height = 2) {
  const path = join(root, runtime, name);
  assert.ok(existsSync(path), `missing private output ${name}`);
  const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, width, name);
  assert.equal(info.height, height, name);
  assert.equal(info.channels, 4, name);
  assert.deepEqual(data, expected, `RGBA mismatch ${name}`);
}

async function verify(cwd, target, sources) {
  const manifest = json(cwd, `${runtime}/manifest.json`);
  const expectedNames = ['critical-bg.png', 'ef_hit2.wav', 'lens1.png', 'lens2.png',
    ...digits.flatMap((_, i) => [`number-${i}.png`, `critical-number-${i}.png`]),
    ...messages.map((_, i) => `msg-${i}.png`), ...blues.map((_, i) => `bluemsg-${i}.png`)];
  assert.equal(manifest.imported.length, expectedNames.length, 'complete imported frame count');
  assert.deepEqual(manifest.imported.map((file) => file.output).sort(), expectedNames.map((name) => `${runtime}/${name}`).sort());
  for (const { prefix, frames } of [{ prefix: 'msg', frames: messages }, { prefix: 'bluemsg', frames: blues }]) {
    for (const [index, frame] of frames.entries()) {
      await pixels(target, `${prefix}-${index}.png`, frame.rgba);
      const entry = manifest.imported.find((file) => file.output === `${runtime}/${prefix}-${index}.png`);
      assert.equal(entry.source, `GRF:data/sprite/이팩트/${prefix}.spr#frame-${index}`);
      assert.equal(entry.kind, 'damage-message');
      assert.equal(entry.key, `${prefix}-${index}`);
    }
  }
  for (let i = 0; i < 10; i += 1) {
    await pixels(target, `number-${i}.png`, digits[i].rgba);
    await pixels(target, `critical-number-${i}.png`, Buffer.from([180, 90, 6, 255, 6, 10, 2, 0, 27, 72, 23, 255, 72, 54, 33, 255]));
    assert.equal(manifest.imported.find((file) => file.key === String(i) && file.kind === 'damage-number').source,
      `GRF:data/sprite/이팩트/숫자.spr#frame-${i}`);
  }
  await pixels(target, 'critical-bg.png', Buffer.from([132, 66, 26, 255, 5, 7, 9, 0, 20, 53, 99, 255, 53, 40, 145, 255]));
  assert.equal(manifest.imported.find((file) => file.key === 'critbg').source,
    'GRF:data/sprite/이팩트/msg.spr#frame-3; RGB×(0.66,0.66,0.66)');
  for (const key of ['lens1', 'lens2']) await pixels(target, `${key}.png`, Buffer.from([11, 22, 33, 120]), 1, 1);
  assert.deepEqual(readFileSync(join(target, runtime, 'ef_hit2.wav')), sources.get('data/wav/effect/ef_hit2.wav'));
  const record = json(cwd, recordPath);
  const provenance = json(cwd, `${runtime}/provenance.json`);
  assert.equal(record.schema, 'odin-damage-private-assets/1');
  assert.equal(record.fileCount, expectedNames.length);
  assert.equal(record.totalBytes, expectedNames.reduce((n, name) => n + readFileSync(join(target, runtime, name)).length, 0));
  assert.deepEqual(record.files.map((file) => file.path).sort(), expectedNames.slice().sort());
  assert.equal(provenance.schema, 'odin-damage-provenance/1');
  assert.equal(provenance.sources.length, sources.size);
  for (const source of provenance.sources) {
    assert.ok(sources.has(source.path), `unexpected source ${source.path}`);
    const bytes = sources.get(source.path);
    assert.equal(source.bytes, bytes.length);
    assert.equal(source.sha256, digest(bytes));
  }
  for (const file of record.files) {
    const bytes = readFileSync(join(target, runtime, file.path));
    assert.equal(file.bytes, bytes.length);
    assert.equal(file.sha256, digest(bytes));
    assert.equal(manifest.imported.find((entry) => entry.output === `${runtime}/${file.path}`).sha256, file.sha256);
    assert.ok(sources.has(file.sourceGrfPath), `source path missing ${file.path}`);
  }
  assert.equal(record.provenanceSha256, digest(readFileSync(join(cwd, runtime, 'provenance.json'))));
  assert.equal(provenance.outputs.length, record.files.length);
  for (const file of record.files) {
    const output = provenance.outputs.find((entry) => entry.path === file.path);
    assert.deepEqual(output, file);
  }
  assert.deepEqual(readdirSync(join(target, runtime)).filter((name) => !name.endsWith('.json')).sort(), expectedNames.sort());
}

function temporary(operation) {
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(join(scratch, 'damage-fixture-'));
  return Promise.resolve().then(() => operation(root)).finally(() => rmSync(root, { recursive: true, force: true }));
}

async function checkPublicCli(root, hook = '') {
  const cwd = join(root, 'repo'); mkdirSync(cwd);
  const extracted = join(root, 'source');
  const sources = fixture(extracted);
  const stage = join(root, 'stage');
  const result = run(cwd, extracted, stage, hook);
  if (hook) {
    assert.match(result.text, /MUTANT_APPLIED/);
    if (result.status !== 0) throw new Error(`mutant crashed rather than failing an output assertion: ${result.text}`);
  }
  assert.equal(result.status, 0, result.text);
  await verify(cwd, stage, sources);
  assert.equal(existsSync(join(cwd, runtime, 'number-0.png')), false, '--stage must not write private bytes in repo');
  const first = { ...snapshot(cwd), ...snapshot(stage) };
  const again = run(cwd, extracted, stage, hook + "\nDate.prototype.toISOString = () => '2099-01-01T00:00:00.000Z';");
  assert.equal(again.status, 0, again.text);
  assert.deepEqual({ ...snapshot(cwd), ...snapshot(stage) }, first, 'second run changed bytes or metadata');
  const legacy = join(root, 'legacy'); mkdirSync(legacy);
  const defaultRun = run(legacy, extracted);
  assert.equal(defaultRun.status, 0, defaultRun.text);
  await verify(legacy, legacy, sources);
  assert.deepEqual(readFileSync(join(legacy, runtime, 'manifest.json')), readFileSync(join(cwd, runtime, 'manifest.json')));
}

void test('public CLI emits every msg/bluemsg frame, retains legacy RGBA and hashes, and regenerates deterministically', { timeout: 90000 }, () => temporary(checkPublicCli));

function fullFixture(root) {
  const full = join(root, 'full');
  const extracted = join(root, 'source');
  const sources = fixture(extracted);
  const header = 'cp949_b64,utf8_path,safe_path,source,size,sha256,type,priority,variant,assumed_winner';
  const rows = [header];
  for (const [path, bytes] of sources) {
    // A lower-priority duplicate with deliberately invalid SPR data proves that
    // the source adapter actually reads assumed_winner, not the first row.
    const safe = path.replaceAll('이팩트', '_uc774_ud329_ud2b8').replaceAll('숫자', '_uc22b_uc790');
    const loser = Buffer.from('not the winning source');
    put(full, `extract/raw/data/${safe}`, loser);
    put(full, `extract/raw/data0/${safe}`, bytes);
    const columns = (archive, value, winner) => ['', path.replaceAll('/', '\\'), safe.replaceAll('/', '\\'), archive,
      value.length, digest(value), path.split('.').pop(), 2, 0, winner].join(',');
    rows.push(columns('data.grf', loser, 0), columns('data0.grf', bytes, 1));
  }
  put(full, 'MANIFEST.csv', rows.join('\r\n') + '\r\n');
  return { full, sources };
}

void test('MANIFEST source adapter verifies bytes/hash, GRF winner and Korean safe paths', { timeout: 90000 }, () => temporary(async (root) => {
  const { full, sources } = fullFixture(root);
  const cwd = join(root, 'repo'); mkdirSync(cwd);
  const stage = join(root, 'stage');
  const result = run(cwd, full, stage, '', true);
  assert.equal(result.status, 0, result.text);
  await verify(cwd, stage, sources);
  const provenance = json(cwd, `${runtime}/provenance.json`);
  assert.equal(provenance.manifestSha256, digest(readFileSync(join(full, 'MANIFEST.csv'))));
  for (const source of provenance.sources) assert.equal(source.grf, 'data0.grf');
  for (const file of json(cwd, recordPath).files) assert.equal(file.grf, 'data0.grf');
  const first = { ...snapshot(cwd), ...snapshot(stage) };
  assert.equal(run(cwd, full, stage, '', true).status, 0);
  assert.deepEqual({ ...snapshot(cwd), ...snapshot(stage) }, first);
  const corruptPath = 'extract/raw/data0/data/sprite/_uc774_ud329_ud2b8/bluemsg.spr';
  const corrupt = readFileSync(join(full, corruptPath)); corrupt[20] ^= 1;
  put(full, corruptPath, corrupt);
  const bad = run(cwd, full, stage, '', true);
  assert.notEqual(bad.status, 0);
  assert.match(bad.text, /MANIFEST bytes\/sha256/);
  assert.deepEqual({ ...snapshot(cwd), ...snapshot(stage) }, first, 'invalid source must not change output');
}));

void test('staging is append-only and preflights every collision before writing anything', { timeout: 90000 }, () => temporary(async (root) => {
  const cwd = join(root, 'repo'); mkdirSync(cwd);
  const source = join(root, 'source'); fixture(source);
  const stage = join(root, 'stage');
  put(stage, `${runtime}/msg-4.png`, Buffer.from('owned preexisting bytes'));
  const before = snapshot(stage);
  const bad = run(cwd, source, stage);
  assert.notEqual(bad.status, 0);
  assert.match(bad.text, /素材碰撞/);
  assert.deepEqual(snapshot(stage), before);
  assert.deepEqual(snapshot(cwd), {});
  const invalid = run(cwd, source, '--write');
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.text, /用法/);
  assert.deepEqual(snapshot(cwd), {});
}));

void test('bluemsg is required but legacy optional hit sound remains optional', { timeout: 90000 }, () => temporary(async (root) => {
  const cwd = join(root, 'repo'); mkdirSync(cwd);
  const source = join(root, 'source'); fixture(source, ['data/sprite/이팩트/bluemsg.spr']);
  const missing = run(cwd, source, join(root, 'stage'));
  assert.notEqual(missing.status, 0, missing.text);
  assert.match(missing.text, /bluemsg\.spr/);
  assert.deepEqual(snapshot(cwd), {});
  const noSound = join(root, 'no-sound');
  fixture(noSound, ['data/wav/effect/ef_hit2.wav']);
  const optional = run(cwd, noSound, join(root, 'stage'));
  assert.equal(optional.status, 0, optional.text);
  const record = json(cwd, recordPath);
  assert.equal(record.fileCount, 34);
  assert.equal(record.files.some((file) => file.path === 'ef_hit2.wav'), false);
}));

const mutations = [
  ['delete-message-frame-call', '      await emitMessageFrame(prefix, index, frame, source);', ''],
  ['drop-last-frame', 'frames.entries()', 'frames.slice(0, -1).entries()'],
  ['omit-blue-messages', "['msg', 'bluemsg']", "['msg']"],
  ['blue-uses-msg-pixels', "prefix === 'msg' ? messageFrames : decodeSpr(source.bytes).frames", 'messageFrames'],
  ['critical-bg-wrong-frame', 'const critical = messageFrames[3];', 'const critical = messageFrames[2];'],
  ['critical-digit-wrong-tint', 'tinted(frame.rgba, 0.9, 0.9, 0.15)', 'tinted(frame.rgba, 0.9, 0.9, 0.9)'],
  ['message-pixels-modified', "await png(frame), source, 'damage-message'", "await png(frame, tinted(frame.rgba, 0.5, 1, 1)), source, 'damage-message'"],
  ['wrong-output-hash', 'const hash = sha256(bytes);', "const hash = '0'.repeat(64);"],
  ['wrong-output-byte-count', 'path: name, bytes: bytes.length,', 'path: name, bytes: bytes.length + 1,'],
  ['wrong-source-path', 'sourceGrfPath: source.path,', "sourceGrfPath: 'data/wrong.spr',"],
  ['wrong-source-hash', 'sha256: sha256(source.bytes)', "sha256: '0'.repeat(64)"],
  ['timestamp-drift', "sourceStatus: 'verified',", "sourceStatus: 'verified', verifiedAt: new Date().toISOString(),"],
];
for (const [name, from, to] of mutations) {
  void test(`registerHooks mutation killed: ${name}`, { timeout: 90000 }, () => temporary(async (root) => {
    const hook = `import { registerHooks } from 'node:module';
      registerHooks({ load(url, context, next) {
        const loaded = next(url, context);
        if (url !== ${JSON.stringify(new URL('./import-ro-damage-assets.mjs', import.meta.url).href)}) return loaded;
        const source = String(loaded.source), from = ${JSON.stringify(from)};
        if (source.split(from).length !== 2) throw Error('mutation anchor drift: ${name}');
        console.log('MUTANT_APPLIED ${name}');
        return { ...loaded, source: source.replace(from, ${JSON.stringify(to)}) };
      }});`;
    await assert.rejects(checkPublicCli(root, hook), (error) => error instanceof assert.AssertionError);
    console.log(`KILLED ${name}: public CLI output assertion`);
  }));
}
