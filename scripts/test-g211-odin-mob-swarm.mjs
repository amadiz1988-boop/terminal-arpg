// G8L-211 海量怪 P2：怪身上的傷害數字／戰鬥特效上限（odin-mob-swarm.mjs）。期望值出處：
// - 特效 140／70／25、爆擊與玩家自己受傷的數字優先保留（派工單 P2、DECISIONS D-MOB-HPBAR）；第幾級由畫質平衡器決定（test-g211-balance）。
// - 數字固定 120、不再降到 60／25；自己的技能不動（使用者 12/22、中控 12/22 21:3x ①）。
// - 數字壽命：Legacy Damage.js:383 delay 1500、COMBO :346 3000（render :555 到期才刪）。
// - 一鍵關閉：MOB_SWARM.on = false＝原廠行為（派工單 R2「一鍵關閉開關」）。
// 假 Legacy：Damage.add／render 與 EffectManager.spam* 照 Damage.js:270／:522、EffectManager.js:410 add（實例進清單）、:582 free（演完時呼叫）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { EFFECT_KEEP, KEEP_MS, MOB_SWARM, NUMBERS, installEffectKeep, installMobSwarm } from '../ops/ro-stack/dashboard/odin-mob-swarm.mjs';

const TYPE = { HEAL: 1, MISS: 2, DAMAGE: 4, ENEMY: 8, COMBO: 16, COMBO_FINAL: 32, SP: 64, CRIT: 128, LUCKY: 256, ENDURE: 512, COMBO_B: 1024 };
const Entity = { TYPE_PC: 0, TYPE_MOB: 5 }, HERO = 77;

function rig() {
  const clock = { t: 1_000_000 }, drawn = [], live = new Set();
  const Damage = { TYPE, add(damage, entity, tick, weapon, type) { drawn.push({ damage, entity, type }); }, render() {} };
  const EffectManager = {
    add(effect) { live.add(effect); },
    spamSkillHit(skill, dest) { const e = { dest, free() { live.delete(e); } }; EffectManager.add(e, {}); },
    spamSkillDamage(skill, dest) { const e = { dest, free() { live.delete(e); } }; EffectManager.add(e, {}); },
    spamSkillBeforeHit() {}, spamSkillRelease() {}, spamSkillMotion(skill, src) { const e = { src, free() { live.delete(e); } }; EffectManager.add(e, {}); },
    spam(p) { const e = { p, free() { live.delete(e); } }; EffectManager.add(e, {}); }, // 地圖環境等非戰鬥入口
  };
  const self = { objecttype: Entity.TYPE_PC }, mob = { objecttype: Entity.TYPE_MOB }, other = { objecttype: Entity.TYPE_PC };
  MOB_SWARM.on = true;
  const r = { cap: 140 }, swarm = installMobSwarm({ Damage, EffectManager, Entity, cap: () => r.cap, self: () => HERO, now: () => clock.t });
  const end = effect => effect.free(); // Legacy 演完：EffectManager.js:582
  return Object.assign(r, { clock, drawn, live, Damage, EffectManager, swarm, self, mob, other, end });
}
const hit = (r, entity = r.mob, type = 0, damage = 1234, tick = r.clock.t) => r.Damage.add(damage, entity, tick, 0, type);

test('數字：最多 120 個，滿了新的不加；忙的時候上限也不變（使用者 12/22：傷害數字永遠不動）', () => {
  for (const cap of [140, 70, 25]) {
    const r = rig(); r.cap = cap;
    for (let i = 0; i < 125; i++) hit(r);
    assert.equal(r.drawn.length, 120); assert.equal(r.swarm.state().dropped.numbers, 5); assert.deepEqual(r.swarm.state().caps, { numbers: 120, effects: cap });
  }
  assert.equal(NUMBERS, 120);
});

test('數字：滿了仍照畫的——爆擊、玩家自己、其他玩家、補血、SP', () => {
  const rows = [['爆擊', r => hit(r, r.mob, TYPE.CRIT)], ['玩家自己受傷', r => hit(r, r.self)], ['其他玩家受傷', r => hit(r, r.other)],
    ['補血', r => hit(r, r.mob, TYPE.HEAL)], ['SP', r => hit(r, r.mob, TYPE.SP)]];
  for (const [name, add] of rows) {
    const r = rig();
    for (let i = 0; i < 120; i++) hit(r);
    add(r);
    assert.equal(r.drawn.length, 121, name);
    hit(r); // 一般怪數字仍滿
    assert.equal(r.drawn.length, 121, name);
  }
});

test('數字：演完（1500 ms；連擊累計 3000 ms）就讓出位子；多段的後幾段從它自己的 tick 起算', () => {
  const r = rig();
  for (let i = 0; i < 119; i++) hit(r);
  hit(r, r.mob, TYPE.COMBO);
  r.clock.t += 1501; hit(r);
  assert.equal(r.drawn.length, 121, '一般數字 1500 ms 到期');
  assert.equal(r.swarm.state().numbers, 2, '119 個一般數字到期，剩連擊累計＋剛加的');
  r.clock.t += 1500; assert.equal(r.swarm.state().numbers, 0, '連擊累計 3000 ms 到期');
  const c = rig();
  hit(c, c.mob, TYPE.COMBO); // 先來的連擊累計比後來的一般數字晚到期
  for (let i = 0; i < 119; i++) hit(c);
  c.clock.t += 1501; hit(c);
  assert.equal(c.drawn.length, 121, '到期判斷不受加入順序影響');
  const q = rig();
  for (let i = 0; i < 120; i++) hit(q, q.mob, 0, 1, q.clock.t + 1000); // 後面的段，1 秒後才開始
  q.clock.t += 1600; hit(q);
  assert.equal(q.drawn.length, 120, '未來 tick 的數字 1600 ms 時還在');
  q.clock.t += 1000; hit(q);
  assert.equal(q.drawn.length, 121, '2501 ms 後到期');
});

test('特效：戰鬥入口加進來的實例才算，滿了整個入口不跑；演完扣回', () => {
  const r = rig();
  for (let i = 0; i < 150; i++) r.EffectManager.spamSkillHit(7, i);
  assert.equal(r.live.size, 140);
  assert.equal(r.swarm.state().dropped.effects, 10);
  r.EffectManager.spam({ effectId: 300 }); // 地圖環境特效不受限、不計
  assert.equal(r.live.size, 141);
  assert.equal(r.swarm.state().effects, 140);
  const some = [...r.live].filter(e => e.dest !== undefined).slice(0, 3);
  some.forEach(r.end); some.forEach(r.end); // 同一個 free 兩次只扣一次
  assert.equal(r.swarm.state().effects, 137);
  r.EffectManager.spamSkillDamage(7, 1);
  assert.equal(r.swarm.state().effects, 138);
});

test('特效上限聽畫質平衡器的（odin-balance.mjs effects()：140／70／25）：降了新的不加、已在畫面上的照常演完；升回來馬上又能加；主角自己的施放動作不受限', () => {
  const r = rig(); for (let i = 0; i < 100; i++) r.EffectManager.spamSkillHit(7, i); assert.equal(r.live.size, 100);
  r.cap = 70; r.EffectManager.spamSkillHit(7, 1); assert.deepEqual([r.live.size, r.swarm.state().dropped.effects], [100, 1], '不砍正在演的');
  [...r.live].slice(0, 31).forEach(r.end); r.EffectManager.spamSkillHit(7, 1); r.EffectManager.spamSkillHit(7, 1); assert.equal(r.live.size, 70);
  r.EffectManager.spamSkillMotion(7, 555, 1); assert.equal(r.live.size, 70, '別人的施放動作：滿了不加'); r.EffectManager.spamSkillMotion(7, HERO, 1); assert.equal(r.live.size, 71, '自己的照演');
  r.cap = 140; r.EffectManager.spamSkillHit(7, 1); assert.equal(r.live.size, 72);
});

test('一鍵關閉：MOB_SWARM.on = false 什麼都不擋、不計', () => {
  const r = rig();
  MOB_SWARM.on = false;
  for (let i = 0; i < 300; i++) { hit(r); r.EffectManager.spamSkillHit(7, i); }
  assert.equal(r.drawn.length, 300);
  assert.equal(r.live.size, 300);
  assert.deepEqual(r.swarm.state().dropped, { numbers: 0, effects: 0 });
  MOB_SWARM.on = true;
});

test('reset（離圖）：計數歸零', () => {
  const r = rig();
  for (let i = 0; i < 60; i++) { hit(r); r.EffectManager.spamSkillHit(7, i); }
  const old = [...r.live];
  for (let i = 0; i < 60; i++) hit(r); assert.equal(r.drawn.length, 120);
  r.swarm.reset();
  for (let i = 0; i < 60; i++) hit(r);
  assert.equal(r.drawn.length, 180);
  assert.equal(r.swarm.state().effects, 0);
  old.forEach(r.end); // 離圖前的特效之後才演完：不扣成負數
  assert.equal(r.swarm.state().effects, 0);
});

// R3 ①：特效類別資源延後釋放。假 Legacy 照 EffectManager.js:410-418（新清單設 needInit）、:509-511（!ready && needInit 才 init）、
// :592-595（渲染途中清單空了呼叫 constructor.free）、:451-468（換圖 free：每個還有清單的類別 constructor.free）。類別照 Cylinder.js:395-415（init 設 ready、free 設回 false）。
function effects({ install = true } = {}) {
  const lists = new Map(); let t = 5000;
  const EM = {
    add(effect) { const C = effect.constructor; if (!lists.has(C)) { lists.set(C, []); C.needInit = true; } lists.get(C).push(effect); },
    render(gl) { for (const [C, list] of lists) { if (!C.ready && C.needInit) { C.init(gl); C.needInit = false; } const left = list.filter(e => !e.done); list.length = 0; list.push(...left); if (!list.length) { C.free(gl); lists.delete(C); } } },
    free(gl) { for (const [C] of lists) C.free(gl); lists.clear(); },
  };
  class Fx { static init() { this.inits++; this.ready = true; } static free() { this.frees++; this.ready = false; } }
  class Sub extends Fx {}
  for (const C of [Fx, Sub]) Object.assign(C, { inits: 0, frees: 0, ready: false });
  EFFECT_KEEP.on = true;
  const keep = install ? installEffectKeep({ EffectManager: EM, now: () => t }) : null;
  const wave = (C = Fx) => { const e = new C(); EM.add(e, {}); EM.render('gl'); e.done = true; EM.render('gl'); }; // 一波：進場、畫一幀、演完、下一幀清單空
  const later = ms => { t += ms; EM.render('gl'); }, expire = () => later(KEEP_MS);
  return { EM, Fx, Sub, keep, wave, expire, later };
}

test('特效保留：原廠每一波都重編（改前基準）；包了之後連續幾波只編一次、畫面用同一支程式', () => {
  const legacy = effects({ install: false });
  for (let i = 0; i < 5; i++) legacy.wave();
  assert.deepEqual([legacy.Fx.inits, legacy.Fx.frees], [5, 5]);
  const r = effects();
  for (let i = 0; i < 5; i++) r.wave();
  assert.deepEqual([r.Fx.inits, r.Fx.frees, r.Fx.ready, r.keep.kept()], [1, 0, true, 1]);
  r.later(KEEP_MS - 1);
  assert.deepEqual([r.Fx.frees, r.keep.kept()], [0, 1], '差 1 毫秒還留著');
  r.later(1);
  assert.deepEqual([r.Fx.frees, r.keep.kept()], [1, 0], '從演完那一刻起滿 KEEP_MS 才還，不另開計時器');
});

test('特效保留：到期照原廠釋放，下一波再編；換圖（EffectManager.free）立刻全部釋放', () => {
  const r = effects();
  r.wave(); r.expire();
  assert.deepEqual([r.Fx.inits, r.Fx.frees, r.Fx.ready, r.keep.kept()], [1, 1, false, 0]);
  r.wave();
  assert.equal(r.Fx.inits, 2);
  r.EM.free('gl');
  assert.deepEqual([r.Fx.frees, r.keep.kept()], [2, 0]);
  r.expire();
  assert.equal(r.Fx.frees, 2, '計時已取消，不會再釋放一次');
});

test('特效保留：換圖時還有實例的類別照原廠釋放一次；關掉（EFFECT_KEEP.on=false）＝原廠行為；子類別各自計', () => {
  const r = effects();
  r.EM.add(new r.Fx(), {}); r.EM.render('gl'); r.EM.free('gl');
  assert.deepEqual([r.Fx.inits, r.Fx.frees, r.keep.kept()], [1, 1, 0]);
  EFFECT_KEEP.on = false;
  r.wave(); r.wave();
  assert.deepEqual([r.Fx.inits, r.Fx.frees, r.keep.kept()], [3, 3, 0]);
  EFFECT_KEEP.on = true;
  r.wave(); r.wave(r.Sub); r.wave(r.Sub);
  assert.deepEqual([r.Sub.inits, r.Sub.frees, r.keep.kept()], [1, 0, 2]);
  r.expire();
  assert.deepEqual([r.Fx.frees, r.Sub.frees, r.Sub.ready], [4, 1, false]);
});

test('特效保留：還有實例在演時絕不釋放；渲染以外直接呼叫 free 立刻照原廠、不留到期再放一次；類別只包一次', () => {
  const r = effects();
  r.wave();
  const wrapped = r.Fx.free; // oxlint-disable-line typescript/unbound-method -- identity check only
  const live = new r.Fx(); r.EM.add(live, {}); r.EM.render('gl'); // 保留中又來一隻、還沒演完
  r.expire();
  assert.deepEqual([r.Fx.frees, r.Fx.ready, r.Fx.inits], [0, true, 1], '在用的程式不可被到期釋放');
  live.done = true; r.EM.render('gl'); r.wave();
  assert.equal(r.Fx.free, wrapped, '同一類別只包一層'); // oxlint-disable-line typescript/unbound-method -- identity check only
  r.Fx.free('gl'); // 渲染以外（例如換圖流程）直接呼叫
  assert.deepEqual([r.Fx.frees, r.keep.kept()], [1, 0]);
  r.expire();
  assert.equal(r.Fx.frees, 1, '已取消的保留不再釋放第二次');
});
