// G8L-211 同款居民各穿各的顏色（odin-town-dye.mjs）：沒染的人（商店、服務 NPC）每個點的顏色都不變；只改指定的部位；同一款的人頭髮和上衣都不重複；離開那座城全放掉。
// 真的圖是私有素材，不在這裡；用同尺寸、每個部位都有的假圖。真圖 15 款逐點比對在交件紀錄。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { LOOKS, PEOPLE, RAMPS, SKINS, createDyes, dyed, outfit, splitLook, splitLooks } from '../ops/ro-stack/dashboard/odin-town-dye.mjs';
import { trimFrame } from '../ops/ro-stack/dashboard/odin-rbl-worker-loads.mjs';

const root = join(import.meta.dirname, '..'), read = p => JSON.parse(readFileSync(join(root, p), 'utf8'));
const fileOf = name => `data\\sprite\\npc\\${name}.spr`;
// 假圖：128 高的方塊，中間 100 排是圖，每排放同樣一批色號（這款用到的＋膚色＋沒人管的 30 號）；第 0 欄透明
function sheet(name) {
  const look = LOOKS[name], ids = [0, 30, 129, 132, 135, ...new Set(Object.values(look.parts).flat().flatMap(([a, b]) => Array.from({ length: b - a }, (_, i) => a + i)))], palette = new Uint8Array(1024);
  for (let i = 0; i < 256; i++) palette.set([(i * 37) % 251, (i * 91) % 241, (i * 53) % 239, 255], i * 4);
  const frames = look.top.map(() => { const data = new Uint8Array(128 * 128); for (let y = 0; y < 100; y++) for (const [x, v] of ids.entries()) data[(y + 14) * 128 + 2 + x] = v; return { type: 0, width: 128, height: 128, originalWidth: 124, originalHeight: 100, data }; });
  return { palette, frames };
}
// 每個點的顏色（一點一個整數，透明＝-1）。比對只數不同的點，不把整張圖丟給 assert.deepEqual：不一樣時它會替幾十萬個元素排差異，吃掉幾十 GB（12/25 真的發生過）
const colours = (spr, palette = spr.palette) => spr.frames.map(f => Int32Array.from(f.data, v => (v ? palette[v * 4] << 16 | palette[v * 4 + 1] << 8 | palette[v * 4 + 2] : -1)));
const differ = (a, b) => { let n = Math.abs(a.length - b.length); for (let k = 0; k < Math.min(a.length, b.length); k++) for (let i = 0; i < a[k].length; i++) n += a[k][i] !== b[k][i]; return n; };
const peopleOf = () => Object.entries(PEOPLE).map(([key, text]) => ({ key, map: key.split(':')[0], cls: Number(key.split(':')[1]), at: key.split(':')[2], wear: outfit(text) }));
const casts = readdirSync(join(root, 'public/ro/data/town-life')).filter(f => !['travel.json', 'sight.json'].includes(f)).flatMap(f => read(`public/ro/data/town-life/${f}`).cast.map(c => ({ ...c, map: f.slice(0, -5) })));
const lookOf = new Map(casts.filter(c => c.local).map(c => [c.id, c.look]));

void test('分組：沒染的人每個點的顏色都不變（商店、服務 NPC 用同一張圖）；每個部位都有自己的色號', () => {
  for (const name of Object.keys(LOOKS)) {
    const spr = sheet(name), was = colours(spr); splitLook(fileOf(name), spr);
    assert.equal(differ(colours(spr), was), 0, `${name} 沒染的人變色了`); assert.deepEqual(Object.keys(spr.g8lParts).toSorted(), Object.keys(LOOKS[name].parts).toSorted(), name);
    const own = Object.values(spr.g8lParts).flat().map(([to]) => to); assert.equal(new Set(own).size, own.length, `${name} 兩個部位共用色號`);
  }
});

void test('染色只改指定的部位：換頭髮，其他每個點照舊；膚色只動膚色', () => {
  for (const name of Object.keys(LOOKS)) {
    const spr = splitLook(fileOf(name), sheet(name)), was = colours(spr);
    for (const [text, mine] of [['髮藍', new Set(spr.g8lParts.髮.map(([to]) => to))], ['膚曬', new Set([129, 130, 131, 132, 133, 134, 135])]]) {
      const now = colours(spr, dyed(spr, text)); let changed = 0, wrong = 0;
      for (const [n, f] of spr.frames.entries()) for (const [i, v] of f.data.entries()) { if (mine.has(v)) changed += now[n][i] !== was[n][i]; else wrong += now[n][i] !== was[n][i]; }
      assert.equal(wrong, 0, `${name} ${text} 動到別的部位`);
      assert.ok(changed > 0, `${name} ${text} 沒有變`);
    }
  }
});

void test('認不得的圖、幀數不對、轉成點陣的：原封不動，那個人照原色', () => {
  const other = sheet('4w_m_01'), was = other.frames[0].data.slice(); splitLook('data\\sprite\\npc\\4_m_job_blacksmith.spr', other); assert.equal(other.g8lParts, undefined); assert.equal(differ([other.frames[0].data], [was]), 0);
  splitLook('data\\sprite\\몬스터\\4w_m_01.spr', other); assert.equal(other.g8lParts, undefined);
  const short = sheet('4w_m_01'); short.frames.pop(); assert.equal(splitLook(fileOf('4w_m_01'), short).g8lParts, undefined);
  const full = sheet('4w_m_01'); full.frames[3].type = 1; assert.equal(splitLook(fileOf('4w_m_01'), full).g8lParts, undefined);
  const dyes = createDyes({ memory: { exist: () => false, set: assert.fail }, kept: new Set(), texture: assert.fail, remove: assert.fail }), key = Object.keys(PEOPLE)[0];
  assert.equal(dyes.file(key, full), null); assert.equal(dyes.wear(key, full), full); assert.equal(dyes.file('geffen:97:1,1', splitLook(fileOf('4w_m_01'), sheet('4w_m_01'))), null, '名單上沒有的人');
});

void test('壞資料也會停：尺寸大得離譜、和資料對不起來、空的、色號用滿，馬上原封不動退回', () => {
  const t0 = performance.now(), bad = [{ height: 1e9 }, { width: 1e9, height: 1e9 }, { height: Infinity }, { height: NaN }, { width: 0 }, { height: -1 }, { data: new Uint8Array(0) }, { data: undefined }, { originalHeight: 1e9 }, { width: 1024, height: 1024, data: new Uint8Array(1024 * 1024) }];
  for (const b of bad) { const spr = sheet('4w_m_01'); Object.assign(spr.frames[2], b); const was = spr.palette.slice(); assert.equal(splitLook(fileOf('4w_m_01'), spr).g8lParts, undefined, JSON.stringify(b).slice(0, 60)); assert.equal(differ([spr.palette], [was]), 0); }
  const full = sheet('4w_m_01'); for (let v = 1; v < 253; v++) full.frames[0].data[v] = v; const was = colours(full); assert.equal(splitLook(fileOf('4w_m_01'), full).g8lParts, undefined, '沒有空色號'); assert.equal(differ(colours(full), was), 0);
  for (const none of [null, undefined, {}, { frames: [] }, { frames: null, palette: new Uint8Array(1024) }]) assert.equal(splitLook(fileOf('4w_m_01'), none), none);
  assert.ok(performance.now() - t0 < 5000);
});

void test('名單：每位都是真的居民；同一款的頭髮、上衣都不重複；部位和色帶都有；同款的人一位不漏', () => {
  const byLook = new Map();
  for (const p of peopleOf()) {
    if (p.map !== 'prontera') { const c = casts.find(q => q.map === p.map && q.id === p.cls && String(q.at) === p.at); assert.ok(c?.local, `${p.key} 不是本地人`); } // 普隆德拉在另一個分支（#1017）
    const look = lookOf.get(p.cls), { 膚: skin, ...cloth } = p.wear; assert.ok(LOOKS[look], `${p.key} 的圖沒分組`);
    if (skin) assert.ok(SKINS[skin], `${p.key} 膚${skin}`);
    for (const [part, name] of Object.entries(cloth)) { assert.ok(LOOKS[look].parts[part], `${p.key} 沒有「${part}」`); assert.ok(RAMPS[name], `${p.key} 沒有「${name}」這條色帶`); }
    if (!byLook.has(look)) byLook.set(look, []); byLook.get(look).push(p);
  }
  for (const [look, L] of byLook) for (const part of ['髮', '衣']) assert.equal(new Set(L.map(p => p.wear[part])).size, L.length, `${look} 有兩位的${part}同色`);
  const crowd = Map.groupBy(casts.filter(c => c.local), c => c.look);
  for (const [look, L] of crowd) if (L.length > 1) for (const c of L) assert.ok(PEOPLE[`${c.map}:${c.id}:${c.at}`], `${look} 在 ${c.map} ${c.at} 沒有配色`);
});

void test('調色盤：一人一張 1 KB，同一位不重做；離開那座城連貼圖放掉', () => {
  const store = new Map(), kept = new Set(), gone = []; let made = 0;
  const dyes = createDyes({ memory: { exist: n => store.has(n), set: (n, d) => store.set(n, d) }, kept, texture: p => { made++; assert.equal(p.length, 1024); return {}; }, remove: n => { gone.push(n); store.delete(n); } });
  const spr = splitLook(fileOf('4w_m_01'), sheet('4w_m_01')), was = spr.palette.slice(), [a, b] = Object.keys(PEOPLE);
  const one = dyes.file(a, spr); assert.equal(dyes.file(a, spr), one); const two = dyes.file(b, spr);
  assert.notEqual(one, two); assert.equal(made, 2); assert.deepEqual([...kept].toSorted(), [one, two].toSorted()); assert.notDeepEqual(store.get(one).palette, store.get(two).palette); assert.deepEqual(spr.palette, was, '共用的調色盤被改了');
  assert.deepEqual(dyes.wear(a, spr).palette, store.get(one).palette, '橫幅的小人和走路的不同色');
  dyes.clear(); assert.deepEqual(gone.toSorted(), [one, two].toSorted()); assert.equal(kept.size + store.size + dyes.size(), 0);
});

void test('Worker：先分組再裁邊；別的檔一律照舊', () => {
  const FileManager = { load(file, done) { done(file.endsWith('4w_kid.spr') ? sheet('4w_kid') : { palette: null }); } }; splitLooks(FileManager);
  FileManager.load(fileOf('4w_kid'), spr => { assert.ok(spr.g8lParts); const was = spr.frames[0].height; spr.frames.forEach(trimFrame); assert.ok(spr.frames[0].height <= was); });
  FileManager.load('data\\prontera.gat', r => assert.deepEqual(r, { palette: null }));
  const gen = readFileSync(join(root, 'scripts/gen-odin-rbl-bundle.mjs'), 'utf8'), at = ['indexedLooks(G8l', 'splitLooks(G8l', 'trimLooks(G8l'].map(s => gen.indexOf(s)); assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2]);
});
