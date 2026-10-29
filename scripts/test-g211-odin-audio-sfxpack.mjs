// G8L-211 奧丁之眼音效打包：清單完整性與紀錄自洽。離線（CI 沒有客戶端）；產生器 --check 需 RO_CLIENT_FULL，見 REPORT。
// 期望來源：W3 的 grf-wav-presence.json（獨立於本包產生器的 GRF 存在清單）、既有 combat-manifest.json、W2 表的檔名。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadRequested } from './generate-odin-audio-sfxpack.mjs';
import { RECORD_PATH, RUNTIME_DIR, buildRecord, collectRequestedNames, outputName, verifyRecord } from './lib/odin-sfxpack.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/^﻿/, '');
const json = (path) => JSON.parse(read(path));
const record = json(RECORD_PATH);
const found = loadRequested();
const presence = json('docs/ro-asset-index/grf-wav-presence.json');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const riff = (extra = 0) => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(8 + extra, 1)]);

test('清單完整性：表中每個檔名都有產物或列在 GRF 缺清單', () => {
  assert.deepEqual(verifyRecord(record, found), []);
  assert.equal(record.requestedCount, found.size);
  assert.equal(record.fileCount + record.grfMissingCount, found.size);
});

test('清單由資料算出：W2 表每個檔名、W3 mob／body／layer 每個 wav 事件都在', () => {
  const tables = json('docs/ro-asset-index/grf-wav-presence.json').tables.filter((row) => ['R6', 'R8', 'R9'].includes(row.table));
  const have = new Set([...record.files.map((f) => f.path), ...record.grfMissing.map((f) => f.path)]);
  for (const row of tables) assert.ok(have.has(outputName(row.file)), `W3 表檔名缺：${row.file}`);
  const mob = json('docs/ro-asset-index/mob-act-sounds.json');
  const body = json('docs/ro-asset-index/body-act-atk.json');
  const layer = json('docs/ro-asset-index/layer-act-sounds.json');
  const names = new Set();
  for (const entry of Object.values(mob.monsters)) for (const key of ['attack', 'hurt', 'die']) {
    for (const e of entry[key]?.events ?? []) names.add(e.file);
    for (const dir of Object.values(entry[key]?.dirDiff ?? {})) for (const e of dir.events ?? []) names.add(e.file);
  }
  for (const entry of Object.values(body.bodies)) for (const key of ['attack1', 'attack2', 'attack3']) for (const e of entry[key]?.events ?? []) names.add(e.file);
  for (const groups of Object.values(layer.sigs)) for (const group of groups) for (const [, name] of group.events) names.add(name);
  names.delete('atk');
  assert.ok(names.size > 100, '事件檔名數量不合理，讀表可能壞了');
  for (const name of names) assert.ok(have.has(outputName(name)), `ACT 事件檔名缺：${name}`);
  assert.ok(!have.has('atk') && !have.has('atk.wav'), '"atk" 是佔位，不是檔案');
});

test('與 W3 獨立的 GRF 存在清單一致：存在者 sha 相同，缺檔者列在缺清單', () => {
  const byPath = new Map(record.files.map((f) => [f.path, f]));
  for (const row of presence.tables) {
    const mine = byPath.get(outputName(row.file));
    if (row.present) { assert.ok(mine, `GRF 有但紀錄沒有：${row.file}`); assert.equal(mine.sha256, row.sha256, row.file); assert.equal(mine.bytes, row.size, row.file); }
  }
  const missing = new Set(record.grfMissing.map((f) => f.path));
  for (const name of presence.actSoundMissing) assert.equal(missing.has(name), found.has(name), `ACT 缺檔 ${name}：在清單內就必須列缺`);
  // q4：短劍揮擊／打擊必在
  for (const name of ['attack_short_sword.wav', '_hit_sword.wav']) assert.ok(byPath.has(name), name);
});

test('與既有 combat-manifest 對齊：重疊檔 sha 相同並標記，新增數字自洽', () => {
  const old = new Map(json(`${RUNTIME_DIR}/combat-manifest.json`).files.map((f) => [f.output.split('/').pop().toLowerCase(), f]));
  for (const file of record.files) {
    const prior = old.get(file.path);
    assert.equal(Boolean(file.inCombatManifest), Boolean(prior), file.path);
    if (prior) assert.equal(file.sha256, prior.sha256, file.path);
  }
  assert.equal(record.newFileCount, record.files.filter((f) => !old.has(f.path)).length);
});

test('產物 wav 不進 Git（.gitignore 擋），紀錄本身可被追蹤', () => {
  const ignored = (path) => spawnSync('git', ['check-ignore', '-q', path], { cwd: new URL('..', import.meta.url), timeout: 30000 }).status === 0;
  assert.ok(ignored(`${RUNTIME_DIR}/attack_short_sword.wav`));
  assert.ok(!ignored(RECORD_PATH));
});

test('collectRequestedNames：四種來源、dirDiff、atk 佔位、大小寫合併', () => {
  const out = collectRequestedNames({
    tables: { WEAPON_SWING_SOUNDS: { 1: ['A.wav'] }, WEAPON_HIT_SOUNDS: { 1: ['_HIT_X.wav'] }, JOB_HIT_SOUNDS: { 1: [] } },
    mob: { monsters: { 1: { attack: { events: [{ file: 'atk' }, { file: 'm.wav' }], dirDiff: { 4: { events: [{ file: 'd.wav' }] } } }, hurt: { events: [] } } } },
    body: { bodies: { b: { attack1: { events: [] }, attack2: { events: [{ file: 'b.wav' }] } } } },
    layer: { sigs: { s: [{ events: [[1, 'L.wav'], [2, 'a.wav']] }] } },
  });
  assert.deepEqual([...out.keys()].sort(), ['_hit_x.wav', 'a.wav', 'b.wav', 'd.wav', 'l.wav', 'm.wav']);
  assert.deepEqual([...out.get('a.wav').kinds].sort(), ['layer', 'table']);
  assert.deepEqual([...out.get('a.wav').names].sort(), ['A.wav', 'a.wav']);
  assert.ok(out.get('d.wav').kinds.has('mob'));
  assert.ok(out.get('b.wav').kinds.has('body'));
});

test('buildRecord：缺檔列入 grfMissing、RIFF／sha 驗證、既有 sha 不同即失敗、多 GRF 變體記錄', () => {
  const good = riff(10);
  const row = (source, bytes, win = false) => ({ source, size: bytes.length, sha: sha(bytes), assumedWinner: win });
  const make = (lookup, existing = new Map(), readBytes = () => good) => buildRecord({
    found: new Map([['a.wav', { names: new Set(['A.wav']), kinds: new Set(['mob']) }], ['z.wav', { names: new Set(['z.wav']), kinds: new Set(['table']) }]]),
    lookup, readBytes, sha256: sha, existing, source: {} });
  const rec = make((key) => (key === 'a.wav' ? [row('data0.grf', good, true)] : undefined));
  assert.deepEqual(rec.grfMissing, [{ path: 'z.wav', requestedAs: [], refs: ['table'] }]);
  assert.equal(rec.files[0].requestedAs[0], 'A.wav');
  assert.deepEqual(verifyRecord(rec, new Map([['a.wav', 1], ['z.wav', 1]])), []);
  const other = riff(99);
  const rec2 = make((key) => (key === 'a.wav' ? [row('data.grf', other), row('data0.grf', good, true)] : undefined));
  assert.equal(rec2.files[0].grf, 'data0.grf');
  assert.equal(rec2.files[0].variants[0].source, 'data.grf');
  assert.throws(() => make(() => [row('data0.grf', good, true)], new Map(), () => Buffer.from('xxxxxxxxxxxxxxxx')), /RIFF/);
  assert.throws(() => make(() => [{ ...row('data0.grf', good, true), sha: '0'.repeat(64) }]), /MANIFEST sha/);
  assert.throws(() => make(() => [row('data0.grf', good, true)], new Map([['a.wav', { sha256: '1'.repeat(64) }]])), /combat-manifest/);
});

test('verifyRecord 抓得到各種破口（記憶體變異）', () => {
  const clone = () => structuredClone(record);
  const detects = (mutate, pattern) => { const bad = clone(); mutate(bad); assert.ok(verifyRecord(bad, found).some((p) => pattern.test(p)), String(pattern)); };
  detects((r) => r.files.pop(), /沒有產物/);
  detects((r) => r.files.push({ ...r.files[0] }), /重複/);
  detects((r) => { r.files[0].bytes += 1; }, /totalBytes|newFileCount/);
  detects((r) => { r.files[0].sha256 = 'zz'; }, /sha256 格式/);
  detects((r) => r.files.reverse(), /未排序/);
  detects((r) => r.files.push({ path: 'extra.wav', bytes: 1, sha256: '0'.repeat(64), refs: [] }), /紀錄有但表中沒有/);
  detects((r) => { r.grfMissing.push({ path: r.files[0].path }); }, /同時在/);
  const bigger = new Map(found); bigger.set('new_in_table.wav', { names: new Set(['new_in_table.wav']), kinds: new Set(['table']) });
  assert.ok(verifyRecord(record, bigger).some((p) => /new_in_table/.test(p)), '表新增檔名而紀錄沒跟上必須紅');
});
