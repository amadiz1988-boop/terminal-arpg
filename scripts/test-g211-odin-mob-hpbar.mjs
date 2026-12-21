// G8L-211 海量怪 P1 血條規則（使用者 12/18，DECISIONS D-MOB-HPBAR；派工單 P1）。期望值出處：
// - 精英（RO 小王、天翼特殊怪）與首領照舊顯示；一般怪預設不顯示；畫面內活著的怪 <5 隻時一般怪受傷顯示；4 隻以下開、7 隻以上才關；已顯示的淡出；
//   只數畫面內未剔除的怪；玩家自己的血條不變（派工單 P1 原文）。
// - 精英名單：map-info 的 isBoss／isMvp（scripts/lib/ro-yaml-records.mjs:60-68 = rAthena get_bosstype，mob.cpp:380-388）；prt_maze03 的
//   bossMonsters 是 1093／1090／1120／1092（public/ro/data/map-info/prt_maze03.json），南門 prt_fild08 沒有。
// - 天翼怪分一般／特殊（精英）／首領（DECISIONS D-TW-ALL）：南門的綠葉果凍 3931（map-info isBoss false）是一般怪。
// 假 Legacy：EntityManager.render 照 Renderer/Entity/EntityRender.js:202-203（life.display 才 render）＋EntityLife.js:203（append 進疊層）；
// 剔除照 EntityManager.js:385-401（culled 的只改 style.display）；死亡照 Entity.js:509-517（remove_tick）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { HPBAR_FADE_MS, HPBAR_OFF, HPBAR_ON, eliteMobIds, installMobHpBar } from '../ops/ro-stack/dashboard/odin-mob-hpbar.mjs';

const MOB = 5, PC = 0, PORING = 1002, BOSS = 1093, TW = 3931;
const Entity = { TYPE_MOB: MOB, TYPE_PC: PC };
const mapInfo = name => JSON.parse(readFileSync(new URL(`../public/ro/data/map-info/${name}.json`, import.meta.url), 'utf8'));

function rig({ load = name => Promise.resolve(mapInfo(name)) } = {}) {
  const clock = { t: 0 }, list = [], layer = { kids: new Set() };
  const EntityManager = {
    forEach: cb => list.forEach(cb),
    render() { for (const e of list) if (!e.culled && e.life.display) { layer.kids.add(e.life.canvas); e.life.canvas.parentNode = layer; e.drawn = true; } },
  };
  const bar = installMobHpBar({ EntityManager, Entity, load, now: () => clock.t });
  let gid = 0;
  const add = (job = PORING, type = MOB, hit = true) => {
    const canvas = { style: {}, parentNode: null, remove() { layer.kids.delete(this); this.parentNode = null; } };
    const e = { GID: ++gid, objecttype: type, _job: job, culled: false, remove_tick: 0, life: { display: hit, canvas } };
    list.push(e);
    return e;
  };
  const frame = (ms = 16) => { clock.t += ms; for (const e of list) e.drawn = false; EntityManager.render(); };
  const shown = e => e.life.canvas.parentNode === layer && e.life.canvas.style.opacity !== '0';
  return { bar, add, frame, list, clock, shown, layer };
}
const settle = async r => { await new Promise(res => setImmediate(res)); r.frame(); };

test('eliteMobIds：map-info 的小王／MVP（南門沒有，prt_maze03 四隻＋天翼精英兩隻）', () => {
  assert.deepEqual([...eliteMobIds(mapInfo('prt_fild08'))], []);
  assert.deepEqual([...eliteMobIds(mapInfo('prt_maze03'))].sort((a, b) => a - b), [1090, 1092, 1093, 1120, 22270, 22274]);
  assert.deepEqual([...eliteMobIds(null)], []);
});

test('門檻是派工單的初值', () => { assert.equal(HPBAR_ON, 4); assert.equal(HPBAR_OFF, 7); });

// 情境表：[說明, 一般怪隻數, 期望一般怪血條在場]
for (const [name, count, want] of [['3 隻', 3, true], ['4 隻', 4, true], ['5 隻（剛進場，未過關門檻）', 5, true], ['7 隻', 7, false], ['30 隻', 30, false]]) {
  test(`南門 ${name}：一般怪血條${want ? '顯示' : '不顯示'}`, async () => {
    const r = rig(); r.bar.map('prt_fild08');
    const mobs = Array.from({ length: count }, () => r.add());
    await settle(r); r.frame(HPBAR_FADE_MS + 1);
    for (const m of mobs) assert.equal(r.shown(m), want);
    for (const m of mobs) assert.equal(m.life.display, true, 'Legacy 的 display 不被改掉');
  });
}

test('怪多時：精英（map-info 小王）與玩家的血條照舊，天翼一般怪收起', async () => {
  const r = rig(); r.bar.map('prt_maze03');
  for (let i = 0; i < 30; i++) r.add();
  const boss = r.add(BOSS), tw = r.add(TW), pc = r.add(1, PC);
  await settle(r); r.frame(HPBAR_FADE_MS + 1);
  assert.deepEqual([r.shown(boss), r.shown(tw), r.shown(pc)], [true, false, true]);
  assert.equal(r.list.filter(e => e._job === PORING && r.shown(e)).length, 0);
});

test('防閃爍：7 隻以上收（淡出），降到 5 隻仍收，4 隻以下才開', async () => {
  const r = rig(); r.bar.map('prt_fild08');
  const mobs = Array.from({ length: 6 }, () => r.add());
  await settle(r);
  assert.ok(mobs.every(r.shown));
  const seventh = r.add(); r.frame();
  // 已顯示的淡出：中間是半透明、還在畫面上
  r.frame(HPBAR_FADE_MS / 2);
  const mid = Number(mobs[0].life.canvas.style.opacity);
  assert.ok(mid > 0 && mid < 1, `淡出中 opacity=${mid}`);
  assert.equal(mobs[0].life.canvas.parentNode !== null, true);
  r.frame(HPBAR_FADE_MS);
  assert.ok(mobs.every(m => !r.shown(m)) && !r.shown(seventh));
  // 降到 5、6 隻：還是收著
  seventh.remove_tick = 1; mobs[5].remove_tick = 1; r.frame();
  assert.equal(r.shown(mobs[0]), false);
  // 4 隻：開回來，opacity 清掉
  mobs[4].remove_tick = 1; r.frame();
  assert.ok(mobs.slice(0, 4).every(r.shown));
  assert.equal(mobs[0].life.canvas.style.opacity, '');
});

test('怪多時新受傷的一般怪不會先閃一下', async () => {
  const r = rig(); r.bar.map('prt_fild08');
  for (let i = 0; i < 10; i++) r.add();
  await settle(r); r.frame(HPBAR_FADE_MS + 1);
  const fresh = r.add(PORING, MOB, false); r.frame();
  fresh.life.display = true; r.frame();
  assert.equal(fresh.life.canvas.parentNode, null);
});

test('只數畫面內未剔除、活著的怪（玩家不算）', async () => {
  const r = rig(); r.bar.map('prt_fild08');
  const mobs = Array.from({ length: 10 }, () => r.add());
  for (const m of mobs.slice(4, 8)) m.culled = true;
  for (const m of mobs.slice(8)) m.remove_tick = 1;
  for (let i = 0; i < 5; i++) r.add(1, PC); // 玩家、NPC 不算怪
  await settle(r);
  assert.ok(mobs.slice(0, 4).every(r.shown), '4 隻在畫面內：顯示');
});

test('名單沒到（讀檔中、讀不到、沒呼叫 map）＝原廠行為：全部顯示', async () => {
  const pending = rig({ load: () => new Promise(() => {}) }); pending.bar.map('prt_fild08');
  const failed = rig({ load: () => Promise.reject(new Error('404')) }); failed.bar.map('prt_fild08');
  const never = rig();
  for (const r of [pending, failed, never]) {
    const mobs = Array.from({ length: 30 }, () => r.add());
    await settle(r); r.frame(HPBAR_FADE_MS + 1);
    assert.ok(mobs.every(r.shown));
    assert.equal(r.bar.state().active, false);
  }
});

test('換圖：舊名單失效、淡出中的 opacity 還原；晚到的舊圖名單不生效', async () => {
  let release;
  const r = rig({ load: name => (name === 'prt_maze03' ? new Promise(res => { release = () => res(mapInfo(name)); }) : Promise.resolve(mapInfo(name))) });
  r.bar.map('prt_fild08');
  const mobs = Array.from({ length: 10 }, () => r.add());
  await settle(r); r.frame(HPBAR_FADE_MS / 2);
  assert.notEqual(mobs[0].life.canvas.style.opacity, '');
  r.bar.map('prt_maze03');
  assert.equal(mobs[0].life.canvas.style.opacity, '');
  await settle(r);
  r.bar.map('prt_fild08'); release(); await settle(r);
  assert.equal(r.bar.state().active, true);
  r.bar.map(null); await settle(r);
  assert.equal(r.bar.state().active, false);
});

test('晚到的上一張圖名單不蓋掉這張圖的（prt_maze03 的小王到了南門是一般怪）', async () => {
  let release;
  const r = rig({ load: name => (name === 'prt_maze03' ? new Promise(res => { release = () => res(mapInfo(name)); }) : Promise.resolve(mapInfo(name))) });
  r.bar.map('prt_maze03'); await settle(r);
  r.bar.map('prt_fild08');
  for (let i = 0; i < 10; i++) r.add();
  const boss = r.add(BOSS);
  await settle(r); release(); await settle(r); r.frame(HPBAR_FADE_MS + 1);
  assert.equal(r.shown(boss), false);
});

test('同圖再進（瞬移、重開）：名單沿用，不回到原廠行為', async () => {
  const r = rig(); r.bar.map('prt_fild08'); await settle(r);
  for (let i = 0; i < 10; i++) r.add();
  r.frame(HPBAR_FADE_MS + 1);
  r.bar.map('prt_fild08'); r.frame();
  assert.equal(r.bar.state().active, true);
  assert.equal(r.list.filter(r.shown).length, 0);
});
