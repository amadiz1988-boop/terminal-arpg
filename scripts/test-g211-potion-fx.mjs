// G8L-211 喝藥水的特效（odin-potion-fx.mjs）：假舞台、假時鐘、假顯示卡、假喇叭
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ALONE, FX, LATE, POTIONS, SHEET, SIZE, SOUND, createPotionFx, placeLight, potionTint } from '../ops/ro-stack/dashboard/odin-potion-fx.mjs';

const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8'), SELF = 3, OTHER = 8, [BRAVE, , BLUE] = [60201, 60202, 60203], RED = 60202;
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(done => setImmediate(done)); };
function stage({ sheet = async () => ({}), sound = async () => 'bytes' } = {}) {
  const w = { now: 1000, level: 0, volume: 0.5, sheets: [], sounds: [], shown: [], heard: [], warned: 0, state: 'running', gone: new Set(), map: new Map() }; let made = 0;
  w.put = (id, more) => { const e = { GID: id, position: [100 + id, 100, 0], _effectStateColor: [1, 1, 1, 1], ...more }; w.map.set(id, e); return e; }; w.put(SELF); w.put(OTHER);
  const context = { get state() { return w.state; }, destination: 'out', decodeAudioData: async b => `decoded ${b}`, createGain: () => ({ gain: {}, connect() {}, disconnect() {} }),
    createBufferSource: () => ({ connect(g) { this.g = g; return g; }, start() { w.heard.push([this.buffer, this.g.gain.value]); } }) };
  w.fx = createPotionFx({ EntityManager: { get: id => w.map.get(id) }, EffectManager: { add: (effect, params) => w.shown.push({ effect, ...params.Inst, ...params.Init }) }, gl: () => ({ isTexture: t => !w.gone.has(t) }), tick: () => w.now, takesAstc: () => true,
    self: () => SELF, level: () => w.level, light: who => (w.lit = who, [0.5, 0.6, 0.8]), audio: () => context, volume: () => w.volume, sheet: async (...a) => { w.sheets.push(a); return sheet(); }, upload: () => `貼圖${++made}`, sound: async url => { w.sounds.push(url); return sound(); }, warn: () => w.warned++ });
  w.drink = async (ef = BRAVE, id = SELF) => { const r = w.fx.take({ e: 'fx', id, ef }); await settle(); return r; };
  return w;
}

void test('★藥水關著（沒有那一筆）和別的特效：原樣放行，什麼都不下載', async () => {
  const w = stage(); for (const e of [{ e: 'fx', id: SELF, ef: 60200 }, { e: 'fx', id: SELF, ef: 60204 }, { e: 'fx', id: SELF, ef: 37 }, { e: 'misc', id: SELF, ef: BRAVE }, { e: 'in', id: SELF }]) assert.equal(w.fx.take(e), false);
  await settle(); assert.deepEqual([w.sheets, w.sounds, w.shown], [[], [], []]);
});
void test('★網頁先上、伺服器還沒更新：缺欄位的、不認得的人、別的特效都原樣放行；不丟錯、不警告、零下載、一格都不畫', async () => {
  const w = stage(), old = [{ e: 'fx' }, { e: 'fx', id: SELF }, { e: 'fx', id: 999, ef: 37 }, { e: 'fx', id: SELF, ef: null }, { e: 'fx', id: SELF, ef: -1 }, { e: 'skill', id: SELF, n: 28 }, { e: 'use', id: SELF }, {}];
  for (const e of old) { const same = JSON.stringify(e); assert.equal(w.fx.take(e), false); assert.equal(JSON.stringify(e), same); }
  await settle(); assert.deepEqual([w.sheets, w.sounds, w.shown, w.heard, w.warned, w.fx.state()], [[], [], [], [], 0, { loaded: false, playing: 0 }]);
});
void test('★素材還沒放上去：只警告一次，不丟錯、不卡住，事件照收', async () => {
  const w = stage({ sheet: async () => { throw new Error('404'); } }); assert.equal(await w.drink(), true); assert.deepEqual([w.shown, w.heard, w.warned, w.fx.state()], [[], [], 1, { loaded: false, playing: 0 }]);
});
void test('★三瓶各是自己的特效，掛在喝的人身上、畫在人前面；圖只抓一次', async () => {
  const w = stage(); for (const [k, ef] of [BRAVE, RED, BLUE].entries()) { assert.equal(await w.drink(ef), true); const s = w.shown[k]; assert.equal(s.effect.fx, FX[k]); assert.equal(s.effect.follow, w.map.get(SELF)); assert.equal(s.ownerAID, SELF); assert.equal(s.renderBeforeEntities, false); assert.equal(s.effect.start, w.now); }
  assert.deepEqual(w.sheets, [[SHEET, true]]);
});
void test('★聲音：只有自己喝勇敢藥水有；紅、藍、別人喝的都沒有，也不下載', async () => {
  const w = stage(); await w.drink(RED); await w.drink(BLUE); await w.drink(BRAVE, OTHER); assert.equal(w.shown.length, 3); assert.deepEqual(w.sounds, []); await w.drink(); assert.deepEqual(w.sounds, [SOUND]); assert.deepEqual(w.heard, [['decoded bytes', 0.5]]);
});
void test('★聲音照音量與靜音：關著不下載；下載時才關掉也不響；喇叭還沒解鎖不響', async () => {
  const w = stage({ sound: async () => { w.volume = w.mute ? 0 : w.volume; return 'bytes'; } }); w.volume = 0; await w.drink(); assert.equal(w.shown.length, 1); assert.deepEqual(w.sounds, []);
  w.now += 5000; w.volume = 1; w.mute = true; await w.drink(); assert.equal(w.sounds.length, 1); assert.deepEqual(w.heard, []); w.now += 5000; w.volume = 1; w.mute = false; w.state = 'suspended'; await w.drink(); assert.deepEqual(w.heard, []); w.state = 'running'; w.now += 5000; await w.drink(); assert.equal(w.heard.length, 1); assert.equal(w.sounds.length, 1);
});
void test('★狩獵一直喝：同一人同一種還在播就不疊也不重播；播完、換一種、換一個人都可以', async () => {
  const w = stage(); await w.drink(RED); w.now += FX[1].ms - 1; await w.drink(RED); assert.equal(w.shown.length, 1); await w.drink(BLUE); await w.drink(RED, OTHER); assert.equal(w.shown.length, 3); w.now += 1; await w.drink(RED); assert.equal(w.shown.length, 4); w.now += 9999; await w.drink(RED); assert.equal(w.fx.state().playing, 1);
});
void test('★吃力時（第 3 級起）只畫自己的', async () => {
  const w = stage(); w.level = ALONE - 1; await w.drink(RED, OTHER); assert.equal(w.shown.length, 1); w.level = ALONE; w.now += 5000; assert.equal(await w.drink(RED, OTHER), true); assert.equal(w.shown.length, 1); await w.drink(RED); assert.equal(w.shown.length, 2); assert.equal(ALONE, 3);
});
void test('躲起來的別人不會因為喝藥水露出來；自己照畫；不在畫面上的人收下、不畫、不下載', async () => {
  const w = stage(); assert.equal(await w.drink(RED, 99), true); w.map.get(OTHER)._effectStateColor[3] = 0; await w.drink(RED, OTHER); assert.equal(w.shown.length, 0); assert.equal(w.sheets.length, 0); w.map.get(SELF)._effectStateColor[3] = 0; await w.drink(RED); assert.equal(w.shown.length, 1);
});
void test('★第一次喝要等圖：到了才開始播；太晚到、人已經走了就不補；抓失敗下次再要', async () => {
  let give; const w = stage({ sheet: () => new Promise((ok, no) => { give = [ok, no]; }) }); await w.drink(); assert.equal(w.shown.length, 0); w.now += 700; give[0]({}); await settle(); assert.equal(w.shown[0].effect.start, w.now); w.now += FX[0].ms - 1; await w.drink(); assert.equal(w.shown.length, 1);
  const two = stage({ sheet: () => new Promise(ok => { give = [ok]; }) }); await two.drink(RED); await two.drink(BLUE); assert.equal(two.sheets.length, 1); give[0]({}); await settle(); assert.equal(two.shown.length, 2);
  const late = stage({ sheet: () => new Promise((ok, no) => { give = [ok, no]; }) }); await late.drink(); late.now += LATE + 1; give[0]({}); await settle(); assert.equal(late.shown.length, 0); await late.drink(); assert.equal(late.shown.length, 1);
  const left = stage({ sheet: () => new Promise((ok, no) => { give = [ok, no]; }) }); await left.drink(RED, OTHER); left.map.delete(OTHER); give[0]({}); await settle(); assert.equal(left.shown.length, 0);
  const bad = stage({ sheet: () => new Promise((ok, no) => { give = [ok, no]; }) }); await bad.drink(); give[1](new Error('斷線')); await settle(); assert.equal(bad.warned, 1); await bad.drink(); give[0]({}); await settle(); assert.equal(bad.shown.length, 1); assert.equal(bad.sheets.length, 2);
});
void test('顯示卡環境換過：圖重抓；聲音抓失敗：特效照演，下次再要', async () => {
  let fail = true; const w = stage({ sound: async () => { if (fail) throw new Error('斷線'); return 'bytes'; } }); await w.drink(); assert.equal(w.shown.length, 1); assert.equal(w.warned, 1); fail = false; w.now += 5000; w.gone.add('貼圖1'); await w.drink(); assert.equal(w.sheets.length, 2); assert.equal(w.shown[1].effect.tex, '貼圖2'); assert.equal(w.heard.length, 1);
});
void test('★紅藍：80 毫秒淡入、300 毫秒淡出，不會一格就全亮；乘上現場的光；勇敢照原樣', async () => {
  const at = t => potionTint(FX[1], t, [1, 1, 1])[3]; assert.deepEqual([at(-5), at(0), at(40), at(80), at(140), at(290), at(440), at(999)], [0, 0, 0.5, 1, 1, 0.5, 0, 0]); assert.deepEqual(potionTint(FX[1], 40, [0.5, 1, 0]), [0.25, 0.5, 0, 0.5]);
  const w = stage(); await w.drink(RED, OTHER); assert.deepEqual(w.shown[0].effect.tint(80), [0.5, 0.6, 0.8, 1]); assert.equal(w.lit, w.map.get(OTHER)); await w.drink(BLUE); assert.equal(w.shown[1].effect.tint(80)[3], 1); await w.drink(); assert.deepEqual(w.shown[2].effect.tint(0), [1, 1, 1, 1]);
});
void test('★現場的光：夜裡變暗、燈火旁亮一點但不超過原色；畫面增強關著＝原樣', () => {
  const env = { tod: { tint: [0.4, 0.5, 0.8] } }; assert.deepEqual(placeLight(undefined, [0, 0, 0]), [1, 1, 1]); assert.deepEqual(placeLight({ env: null, lamps: [] }, [0, 0, 0]), [1, 1, 1]); assert.deepEqual(placeLight({ env, lamps: [] }, [0, 0, 0]), [0.4, 0.5, 0.8]);
  const lamp = [10.5, -3, 20.5, 5, 1, 0.5, 0.5], near = placeLight({ env, lamps: [lamp] }, [10, 20, 2]); assert.ok(Math.abs(near[0] - 0.84) < 1e-9 && Math.abs(near[1] - 0.775) < 1e-9 && near[2] === 1); assert.deepEqual(placeLight({ env, lamps: [lamp] }, [30, 20, 2]), [0.4, 0.5, 0.8]);
});
void test('每一格都在圖內', () => { for (const fx of FX) for (const [x, y, wide, high] of fx.f) assert.ok(x >= 0 && y >= 0 && x + wide <= SIZE[0] && y + high <= SIZE[1]); });
void test('私有素材清單和網址上的版本是同一批', () => {
  const list = JSON.parse(readFileSync(new URL('../docs/project-control/odin-potion-fx-v1-private-assets.json', import.meta.url), 'utf8')), sha = Object.fromEntries(list.files.map(f => [f.path, f.sha256.slice(0, 12)]));
  assert.deepEqual(sha, { 'potion-brave.wav': SOUND.split('?v=')[1], 'potion.astc.gz': SHEET.astc, 'potion.webp': SHEET.webp }); for (const f of list.files) if (f.width) assert.deepEqual([f.width, f.height], SIZE); assert.deepEqual(POTIONS, [BRAVE, BLUE]);
});
void test('舞台接線：喝藥水那一筆先收下，不交給 Legacy；音量和靜音跟頁面同一個', () => {
  const s = read('odin-rbl-stage.mjs'); assert.ok(s.includes('light: who => placeLight(gfx?.shadowLight, who.position)') && s.includes('draw = event => { if (potionFx.take(event)) return true; const one = heroMoves.before(event);')); assert.ok(/potionFx = createPotionFx\(\{.*self: \(\) => Session\.AID, level: \(\) => balance\.level, .*audio: audioContext, volume: \(\) => \(AudioPreferences\.Sound\.play \? SoundManager\.volume : 0\)/.test(s));
});
