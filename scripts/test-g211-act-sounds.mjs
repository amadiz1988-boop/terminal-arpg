// G8L-211 W3：ACT 聲音抽取。期望來源：RBL Loaders/Action.js（欄位格式）與 EntityAction.js（動作編號），
// 以測試內自己組的 ACT 位元組驗 decodeAct；已提交產生物以結構不變量＋Poring／Fabre 與 ACT 原值核對。
// 產生器的 --check 需要 RO_CLIENT_FULL（台版 GRF 拆包），不在 CI；本測試不依賴該資料夾。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { decodeAct } from './lib/ro-client-image.mjs';
import { BODY_ATTACK_MOTIONS, DIRECTIONS, MONSTER_MOTIONS, actCategory, isVoiceSound, motionEvents, wavNames } from './lib/ro-act-sounds.mjs';

const json = (path) => JSON.parse(readFileSync(new URL(`../docs/ro-asset-index/${path}`, import.meta.url), 'utf8'));
const i32 = (value) => { const b = Buffer.alloc(4); b.writeInt32LE(value); return b; };
const f32 = (value) => { const b = Buffer.alloc(4); b.writeFloatLE(value); return b; };

// 依 RBL Action.js 欄位順序組 ACT：actions[].frames[].sound、sounds[]、intervals[]。
function buildAct({ minor, actions, sounds = [], intervals = [], anchors = false }) {
  const count = Buffer.alloc(2);
  count.writeUInt16LE(actions.length);
  // 標頭：'AC'、次版號、主版號（decodeAct：version＝byte3＋byte2/10）、動作數、補到 16 byte。
  const parts = [Buffer.from('AC'), Buffer.from([minor, 2]), count, Buffer.alloc(10)];
  const version = 2 + minor / 10;
  for (const action of actions) {
    parts.push(i32(action.length));
    for (const sound of action) {
      parts.push(Buffer.alloc(32), i32(0)); // 32 byte 未知區＋0 個圖層
      if (version >= 2) parts.push(i32(sound));
      if (anchors) parts.push(i32(0));
    }
  }
  if (version >= 2.1) {
    parts.push(i32(sounds.length));
    for (const name of sounds) parts.push(Buffer.concat([Buffer.from(name, 'latin1'), Buffer.alloc(40)]).subarray(0, 40));
    if (version >= 2.2) for (const interval of intervals) parts.push(f32(interval));
  }
  return Buffer.concat(parts);
}

test('decodeAct keeps sounds[], per-frame sound index and raw interval (RBL Action.js:48-60,144)', () => {
  const act = decodeAct(buildAct({ minor: 4, anchors: true, sounds: ['atk', 'poring_move.wav'],
    actions: [[-1, 1, 0], [-1]], intervals: [4, 1] }));
  assert.deepEqual(act.sounds, ['atk', 'poring_move.wav']);
  assert.deepEqual(act.actions[0].frames.map((frame) => frame.sound), [-1, 1, 0]);
  assert.deepEqual(act.actions[1].frames.map((frame) => frame.sound), [-1]);
  assert.deepEqual(act.actions.map((action) => action.interval), [4, 1]);
  assert.deepEqual(act.actions.map((action) => action.delay), [100, 25]); // 既有欄位不變
});

test('decodeAct version rules: 2.0 has frame sound but no table; sound index never swallows anchors', () => {
  const v20 = decodeAct(buildAct({ minor: 0, actions: [[5, -1]] }));
  assert.deepEqual(v20.sounds, []);
  assert.deepEqual(v20.actions[0].frames.map((frame) => frame.sound), [5, -1]);
  const v23 = decodeAct(buildAct({ minor: 3, anchors: true, sounds: ['a.wav'], actions: [[0]], intervals: [1] }));
  assert.equal(v23.actions[0].frames[0].sound, 0);
  assert.deepEqual(v23.actions[0].frames[0].anchors, []);
  assert.deepEqual(v23.sounds, ['a.wav']);
});

test('decodeAct decodes CP949 sound names (RBL 武器打擊表的韓文檔名)', () => {
  const name = Buffer.concat([Buffer.from('_hit_'), Buffer.from('b1c7c3d1', 'hex'), Buffer.from('.wav')]);
  const bytes = buildAct({ minor: 1, sounds: ['x'], actions: [[0]] });
  // 把聲音表唯一一格改成 CP949 名稱（聲音表在檔尾 4+40 byte）。
  Buffer.concat([name, Buffer.alloc(40 - name.length)]).copy(bytes, bytes.length - 40);
  assert.deepEqual(decodeAct(bytes).sounds, ['_hit_권총.wav']);
});

test('motionEvents: ms = frame × interval × 25, direction diffs kept, missing action → null', () => {
  const act = decodeAct(buildAct({ minor: 2, sounds: ['atk', 'hit.wav'],
    actions: Array.from({ length: 16 }, (_, index) => (index === 8 + 3 ? [-1, -1, 1] : index >= 8 && index < 16 ? [-1, 0] : [-1, -1])),
    intervals: Array(16).fill(2) }));
  const result = motionEvents(act, 1);
  assert.equal(result.frameMs, 50);
  assert.deepEqual(result.events, [{ frame: 1, ms: 50, file: 'atk' }]);
  assert.deepEqual(Object.keys(result.dirDiff), ['3']);
  assert.deepEqual(result.dirDiff[3].events, [{ frame: 2, ms: 100, file: 'hit.wav' }]);
  assert.equal(motionEvents(act, 2), null);
});

test('actCategory and voice classifier', () => {
  assert.equal(actCategory('data\\sprite\\인간족\\몸통\\남\\도둑_남.act'), 'body');
  assert.equal(actCategory('data\\sprite\\인간족\\arch_mage\\x.act'), 'job-dir');
  assert.equal(actCategory('data\\sprite\\몬스터\\poring.act'), 'monster');
  assert.equal(actCategory('data\\texture\\x.act'), 'other');
  assert.ok(isVoiceSound('damage_male.wav') && isVoiceSound('die_swordman_female.wav'));
  assert.ok(!isVoiceSound('player_wooden_male.wav') && !isVoiceSound('poring_die.wav'));
});

test('GRF wav presence covers every R6/R8/R9/R10 name and none is missing in the TW GRF', () => {
  const presence = json('grf-wav-presence.json');
  const expected = wavNames();
  assert.equal(expected.length, 34); // R6 14 + R9 11+5 + R8 3 + R10 1
  assert.deepEqual(presence.tables.map(({ table, file }) => ({ table, file })), expected);
  assert.deepEqual(presence.tables.filter((row) => !row.present), []);
  for (const file of ['attack_short_sword.wav', '_hit_sword.wav']) {
    assert.ok(presence.tables.some((row) => row.file === file && row.present), `q4: ${file}`);
  }
  for (const row of presence.tables) assert.match(row.sha256, /^[0-9a-f]{64}$/);
});

test('Poring/Fabre ACT sound events (ACT values, RBL Action.js frame×interval×25)', () => {
  const { monsters } = json('mob-act-sounds.json');
  const monsterIndex = json('monsters.json').entries;
  for (const id of [1002, 1007]) {
    assert.equal(monsters[id].actSha256, monsterIndex.find((entry) => entry.mobId === id).sprite.actSha256);
  }
  assert.deepEqual(monsters[1002].attack.events, [{ frame: 11, ms: 275, file: 'poring_attack.wav' }, { frame: 12, ms: 300, file: 'atk' }]);
  assert.deepEqual(monsters[1002].hurt.events, [{ frame: 1, ms: 100, file: 'poring_damage.wav' }]);
  assert.deepEqual(monsters[1002].die.events, [{ frame: 1, ms: 25, file: 'poring_die.wav' }]);
  assert.deepEqual(monsters[1007].hurt.events, [{ frame: 0, ms: 0, file: 'monster_insect.wav' }, { frame: 1, ms: 100, file: 'fabre_damage.wav' }]);
  assert.deepEqual(monsters[1007].die.events, [{ frame: 1, ms: 100, file: 'fabre_die.wav' }]);
  assert.deepEqual(monsters[1007].attack.events, [{ frame: 2, ms: 200, file: 'atk' }, { frame: 3, ms: 300, file: 'fabre_attack.wav' }]);
  assert.deepEqual(Object.keys(monsters[1007].attack.dirDiff), ['4', '5']);
});

test('body ACT census: atk placeholder never appears in player ACT categories; R23 voices not in human body ACT', () => {
  const body = json('body-act-atk.json');
  for (const category of ['body', 'job-dir', 'robe', 'shield', 'item']) assert.equal(body.categoryCensus[category].withAtkPlaceholder, 0, category);
  assert.ok(body.categoryCensus.monster.withAtkPlaceholder > 1000);
  assert.ok(Object.keys(body.voiceCensus).includes('damage_male.wav'));
  for (const paths of Object.values(body.voiceCensus)) assert.ok(paths.every((path) => !path.includes('인간족')));
  for (const entry of Object.values(body.bodies)) for (const motion of ['attack1', 'attack2', 'attack3']) {
    const value = entry[motion];
    if (value) assert.ok(value.events.every((event) => event.frame < value.frames), 'event frame within action');
  }
  const thief = Object.entries(body.bodies).find(([key]) => key.includes('도둑_남.act'))[1];
  assert.deepEqual(thief.attack2.events, [{ frame: 4, ms: 400, file: 'attack_short_sword.wav' }]);
});

test('action numbers equal RBL EntityAction.js (monster :222-230, player :159-174), 8 directions', () => {
  assert.deepEqual({ ...MONSTER_MOTIONS }, { attack: 2, hurt: 3, die: 4 });
  assert.deepEqual({ ...BODY_ATTACK_MOTIONS }, { attack1: 5, attack2: 10, attack3: 11 });
  assert.equal(DIRECTIONS, 8);
});

// 全量＝出生點 ∪ 召喚。先前只量出生點 125/1186＝10.5%；本案例分母含召喚，分子是該 id 在 mob-act-sounds 有自己的 ACT。
// 數量從名冊、聲音索引、私有素材紀錄推導。覆蓋率仍印出，並加只准變好的下限。
// #581 合併實測（6704a0402）：covered＝1128、fullCount＝1483，當時印出 76.1%。
// 未捨入比值 1128/1483 ≈ 0.76062。字面 0.761 高於該次實測，直接 >= 0.761 會讓基準本身失敗。
const MIN_COVERED = 1128;
const MIN_RATIO = 1128 / 1483;
test('full mob roster has its own atlas or an explicit missing reason; sound coverage is derived', () => {
  const roster = json('odin-mob-roster.json');
  const sounds = json('mob-act-sounds.json');
  const manifest = JSON.parse(readFileSync(new URL('../public/ro/client/monsters/manifest.json', import.meta.url), 'utf8'));
  const record = JSON.parse(readFileSync(new URL('../docs/project-control/odin-monster-actions-v1-private-assets.json', import.meta.url), 'utf8'));
  const legacyRows = Object.entries(manifest).filter(([, entry]) => entry.output).sort((a, b) => a[0].localeCompare(b[0]));
  assert.equal(legacyRows.length, 127);
  assert.equal(createHash('sha256').update(JSON.stringify(legacyRows)).digest('hex'), roster.legacyManifestSha256);
  assert.equal(roster.legacyManifestSha256, '74e32ecf9f5f3732aea74c8093198707c021bb89b6c51ba88f7617c0a7210e38');
  const files = new Set(record.files.map((file) => file.path));
  const byMob = new Map();
  for (const entry of Object.values(manifest)) {
    assert.equal(byMob.has(entry.mobId), false, `duplicate manifest mob ${entry.mobId}`);
    byMob.set(entry.mobId, entry);
    assert.ok(files.has(`${entry.key}.png`), `atlas record missing ${entry.key}.png`);
  }
  const missing = new Set(roster.missing.map((row) => row.mobId));
  assert.equal(roster.ids.length, roster.fullCount);
  assert.equal(missing.size, roster.missingCount);
  for (const id of roster.ids) {
    const entry = byMob.get(id);
    const hasAtlas = Boolean(entry && files.has(`${entry.key}.png`));
    assert.equal(hasAtlas, !missing.has(id), `mob ${id} atlas=${hasAtlas} missing=${missing.has(id)}`);
  }
  const covered = roster.ids.filter((id) => sounds.monsters[id]).length;
  const coveragePct = (covered / roster.fullCount * 100).toFixed(1);
  console.log(`mob sound coverage ${covered}/${roster.fullCount} (${coveragePct}%)`);
  assert.ok(covered >= MIN_COVERED, `covered ${covered} < MIN_COVERED ${MIN_COVERED}`);
  assert.ok(covered / roster.fullCount >= MIN_RATIO, `ratio ${covered}/${roster.fullCount} < MIN_RATIO ${MIN_RATIO}`);
  assert.equal(covered + roster.missingCount, roster.fullCount);
  assert.deepEqual(sounds.unresolved, []);
  assert.equal(record.pngCount, Object.keys(sounds.monsters).length);
});

test('generator exits non-zero when the client monster manifest is missing', { timeout: 30_000 }, () => {
  const missingManifest = join(tmpdir(), `g211-act-sounds-missing-${process.pid}`, 'manifest.json');
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const generator = fileURLToPath(new URL('./generate-ro-act-sounds.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [generator, '--check'], {
    cwd: repoRoot,
    env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=256', RO_CLIENT_MONSTER_MANIFEST: missingManifest },
    encoding: 'utf8',
    timeout: 20_000,
  });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  assert.notEqual(result.status, 0, output.slice(0, 500));
  assert.match(output, /missing client monster manifest:/);
  assert.ok(output.includes(missingManifest), output.slice(0, 500));
});
