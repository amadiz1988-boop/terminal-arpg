// G8L-211 主角怪一直放技能（odin-hero-moves.mjs）：假舞台、假時鐘、假顯示卡
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { HEROES, KEEP, HeroMove, createHeroMoves } from '../ops/ro-stack/dashboard/odin-hero-moves.mjs';

const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8'), table = JSON.parse(read('odin-hero-moves.json')), SELF = 3, HERO = 7001;
const settle = () => new Promise(done => setImmediate(done)), view = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -20, 1], lens = [1.8, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -1, 0];
function stage({ sheet = async () => ({}), book = async () => table } = {}) {
  const w = { tables: 0, now: 1000, asked: [], freed: [], gone: new Set(), effects: [], added: [], map: new Map(), warned: 0 }; let made = 0;
  const gl = { isTexture: t => !w.gone.has(t), deleteTexture: t => w.freed.push(t) };
  w.put = (id, job, x, y) => { const e = { GID: id, _job: job, position: [x, y, 0], action: 0, ACTION: { IDLE: 0, WALK: 1, HURT: 3, DIE: 4 }, sets: [], setAction(a) { this.sets.push(a); this.action = a.action; } }; w.map.set(id, e); return e; };
  w.put(SELF, 0, 100, 100); w.boss = w.put(HERO, 22280, 104, 100);
  w.moves = createHeroMoves({ EntityManager: { get: id => w.map.get(id) }, EffectManager: { add: (effect, params) => { w.effects.push({ effect, ...params.Inst }); w.added.push(Object.assign(effect, { _Params: params })); } }, gl: () => gl, tick: () => w.now, takesAstc: () => true,
    table: () => { w.tables++; return book(); }, sheet: async (hero, astc) => { w.asked.push([hero.sheet, astc]); return sheet(hero); }, upload: () => `貼圖${++made}`, warn: () => w.warned++ });
  w.enter = async (cls = 22280) => { w.moves.before({ e: 'in', id: HERO, kd: 'mob', cls }); await settle(); };
  w.cast = (k, s = HERO, t = SELF) => { const e = w.moves.before({ e: 'skl', s, t, sk: 184 + k, lv: 1, amo: 924, dmg: 10 }); w.moves.after(e); return e; };
  return w;
}
// 記下畫了什麼的假顯示卡
function draws(effect, tick) {
  const out = {}, gl = new Proxy({}, { get: (_, k) => (k === 'drawArrays' ? () => { out.drawn = true; } : /^uniform/.test(k) ? (name, ...v) => { out[name] = v; } : k === 'createBuffer' ? () => ({}) : typeof k === 'string' && /^[A-Z]/.test(k) ? k : () => {}) });
  HeroMove.compile = () => ({ uniform: new Proxy({}, { get: (_, k) => k }), attribute: { aCorner: 0 } });
  HeroMove.init(gl); HeroMove.beforeRender(gl, view, lens); effect.render(gl, tick); return out;
}

void test('★十四位、每位三到五招：動作與特效都對得到，打中在下一招之前，圖集裡每一格都在圖內', () => {
  assert.deepEqual(Object.keys(table.heroes).map(Number), Array.from({ length: 14 }, (_, i) => HEROES[0] + i)); assert.equal(HEROES[1], 22293);
  for (const [cls, hero] of Object.entries(table.heroes)) {
    assert.ok(hero.moves.length >= 3 && hero.moves.length <= 5, cls); for (const h of [hero.astc, hero.webp]) assert.match(h, /^[0-9a-f]{12}$/);
    hero.moves.forEach(([fx, act, starts, hit], i) => { const start = starts[0], total = hero.moves.length;
      const f = hero.fx[fx], [action, long] = hero.acts[act]; assert.ok(f.f.some(Boolean)); assert.ok(action >= 5); assert.ok(long >= 800 && long <= 4000, `${cls} 第 ${i + 1} 招動作 ${long}`); assert.deepEqual([...starts].sort((a, b) => a - b), starts);
      assert.ok(start >= 0 && start < hit && hit < long, `${cls} 第 ${i + 1} 招 ${start}→${hit}`); assert.ok(Math.max(long, starts.at(-1) + f.ms) >= 1250); assert.notEqual(hero.moves[(i + 1) % total][0], fx, `${cls} 第 ${i + 1} 招連放兩次`);
      for (const r of f.f) if (r) assert.ok(r[0] >= 0 && r[1] >= 0 && r[0] + r[2] <= table.w && r[1] + r[3] <= table.h);
    });
  }
});
void test('★每招輪流：每一招換成那位自己的動作和特效，放完回到站著', async () => {
  const w = stage(); await w.enter(); const { acts, moves, fx } = table.heroes[22280];
  let shown = 0;
  for (let k = 0; k < moves.length; k++) {
    const e = w.cast(k); assert.equal(e.sk, 0); assert.equal(e.amo, moves[k][3]); assert.equal(e.dmg, 10); // 不要 Legacy 的特效；傷害數字跟著天翼這招打中的時刻；傷害是伺服器的
    const set = w.boss.sets[k], mine = w.effects.slice(shown), { effect, renderBeforeEntities } = mine[0]; shown = w.effects.length; assert.equal(set.action, acts[moves[k][1]][0]); assert.equal(set.repeat, false); assert.equal(set.next.action, 0); assert.equal(set.next.delay, w.now + acts[moves[k][1]][1]);
    assert.equal(effect.fx, fx[moves[k][0]]); assert.deepEqual(mine.map(m => m.effect.start), moves[k][2].map(t => w.now + t)); assert.equal(renderBeforeEntities, fx[moves[k][0]].layer === 0); w.now += 4000;
  }
  assert.equal(w.asked.length, 1);
});
void test('★招式特效還在播時，別人離開、施法中斷：原廠清特效那一段不丟錯，也不誤清主角的（手機 12/28 out／cancel／unitdel 三筆被跳過）', async () => {
  const w = stage(); await w.enter(); w.cast(0); assert.ok(w.added.length > 0);
  const vendor = read('vendor/rbl/Renderer/EffectManager.js'), at = vendor.indexOf('function clean(name, AID, effectID)'), body = vendor.slice(at, vendor.indexOf('function cleanRepeat(', at)); assert.ok(at > 0 && body.includes('._Params.Init.ownerAID')); // 原廠真的那一段，不是仿寫
  const list = { hero: [...w.added] }, clean = new Function('_list', '_gl', `${body}; return clean;`)(list, {});
  clean('hero', 8, undefined); clean('hero', 8, [12, 60]); assert.deepEqual(list.hero, w.added);
});
void test('畫在人後面的特效：照原廠的圖層', async () => {
  const own = structuredClone(table); own.heroes[22280].fx.forEach(f => { f.layer = 0; }); const w = stage({ book: async () => own }); await w.enter(); w.cast(0); assert.ok(w.effects.length > 0 && w.effects.every(e => e.renderBeforeEntities === true));
});
void test('招式表抓失敗：不出錯，下次再要一次', async () => {
  let fail = true; const w = stage({ book: async () => { if (fail) throw new Error('斷線'); return table; } }); await w.enter(); assert.equal(w.warned, 1); assert.equal(w.asked.length, 0); fail = false; await w.enter(); assert.equal(w.tables, 2); assert.equal(w.asked.length, 1);
});
void test('別的怪、別的招、普通攻擊原樣放行；死掉的不再起身', async () => {
  const w = stage(); await w.enter(); w.put(8, 1002, 90, 90);
  for (const e of [{ e: 'skl', s: 8, t: SELF, sk: 184 }, { e: 'skl', s: HERO, t: SELF, sk: 136 }, { e: 'skl', s: HERO, t: SELF, sk: 190 }, { e: 'act', s: HERO, t: SELF }, { e: 'skl', s: 99, t: SELF, sk: 184 }]) { assert.equal(w.moves.before(e), e); w.moves.after(e); }
  assert.equal(w.effects.length, 0); w.boss.action = 4; w.cast(0); assert.equal(w.boss.sets.length, 0); assert.equal(w.effects.length, 0);
});
void test('★演招的時候被打不會停；走路、倒下照樣；演完了就會有被打的姿勢', async () => {
  const w = stage(); await w.enter(); w.cast(0); const long = table.heroes[22280].acts[table.heroes[22280].moves[0][1]][1], b = w.boss, n = () => b.sets.length; b.setAction({ action: 3 }); assert.equal(n(), 1);
  b.setAction(b.sets[0].next); assert.equal(n(), 2); b.setAction({ action: 1 }); assert.equal(n(), 3); w.cast(1); assert.equal(n(), 4); w.now += long; b.setAction({ action: 3 }); assert.equal(n(), 5); const same = b.setAction; w.cast(0); assert.equal(b.setAction, same); w.now += 100; b.setAction({ action: 3 }); assert.equal(n(), 6); // 每一招都重新護住，但只包一層
  b.setAction({ action: 4 }); assert.equal(b.action, 4);
});
void test('圖還沒到：動作照演、沒有特效，不出錯；抓失敗下一招再要一次', async () => {
  let fail = true; const w = stage({ sheet: async () => { if (fail) throw new Error('斷線'); return {}; } }); await w.enter(); assert.equal(w.warned, 1);
  w.cast(0); assert.equal(w.boss.sets.length, 1); assert.equal(w.effects.length, 0); await settle(); assert.equal(w.asked.length, 2); fail = false; w.cast(1); await settle(); w.cast(1); assert.equal(w.effects.length, table.heroes[22280].moves[1][2].length); assert.equal(w.asked.length, 3);
});
void test('★沒遇到主角不下載；同一位只抓一次；最多留兩位；顯示卡環境換過就重抓', async () => {
  const w = stage(); w.moves.before({ e: 'in', id: 5, kd: 'mob', cls: 1002 }); w.moves.before({ e: 'in', id: 5, kd: 'mob', cls: 22294 }); await settle(); assert.equal(w.asked.length, 0); assert.equal(w.tables, 0);
  await w.enter(22280); await w.enter(22280); assert.equal(w.asked.length, 1); await w.enter(22281); await w.enter(22282); assert.equal(KEEP, 2); assert.deepEqual(w.freed, ['貼圖1']); assert.deepEqual(w.moves.state().sheets, [[22281, true], [22282, true]]);
  w.gone.add('貼圖3'); await w.enter(22282); assert.equal(w.asked.length, 4);
});
const fx = o => ({ mode: 8, layer: 1, ms: 500, x: 0, y: 0, dir: 0, f: [[0, 0, 100, 50, 0, 0, 100, 50], [100, 0, 100, 50, 0, 0, 100, 50]], ...o }), ent = (...position) => ({ position });
const make = (o, from = ent(100, 100, 0), to = ent(104, 100, 0)) => new HeroMove({ fx: fx(o), tex: 1, box: [200, 100], from, to, start: 1000 });
void test('★特效照時間一格一格播，播完自己收掉；還沒開始不畫', () => {
  const e = make({}, ent(0, 0, 0), ent(0, 0, 0)); assert.equal(draws(e, 999).drawn, undefined); assert.equal(e.needCleanUp, undefined); assert.deepEqual(draws(e, 1000).uUv, [0, 0, 0.5, 0.5]); assert.deepEqual(draws(e, 1300).uUv, [0.5, 0, 0.5, 0.5]); assert.equal(draws(e, 1500).drawn, undefined); assert.equal(e.needCleanUp, true);
});
void test('★擺的位置：地面不跟、腳下跟著目標、身上跟著施放者、飛的從施放者到目標或穿過去', () => {
  const at = (mode, tick, move) => { const from = ent(100, 100, 0), to = ent(104, 100, 0), e = make({ mode }, from, to); if (move) { from.position[1] = 90; to.position[1] = 80; } draws(e, tick); return e.position.map(v => +v.toFixed(2)); };
  assert.deepEqual(at(8, 1100, true), [104, 100, 0]); assert.deepEqual(at(4, 1100, true), [104, 80, 0]); assert.deepEqual(at(7, 1100, true), [100, 90, 0]);
  assert.deepEqual(at(1, 1000), [100, 100, 0]); assert.deepEqual(at(1, 1140), [102, 100, 0]); assert.deepEqual(at(5, 1140), [102, 100, 0]); assert.deepEqual(make({ mode: 5 }).there, [104, 100, 0]); assert.deepEqual(make({ mode: 5 }, ent(100, 100, 0), ent(100, 102, 0)).there, [100, 104, 0]);
  const { uTurn } = draws(make({ mode: 1 }, ent(-4, 0, 0), ent(4, 0, 0)), 1140); assert.ok(uTurn[0] > 0.99 && Math.abs(uTurn[1]) < 0.01); assert.ok(draws(make({ mode: 1, dir: 180 }, ent(-4, 0, 0), ent(4, 0, 0)), 1140).uTurn[0] < -0.99);
});
void test('★鏡頭很近也不會蓋滿整個畫面：最大佔四分之三', () => {
  const big = make({ f: [[0, 0, 100, 50, 0, 0, 2000, 400]] }, ent(0, 0, 0), ent(0, 0, 0)), { uBox } = draws(big, 1000), share = uBox[2] / 35 * lens[0] / 20 / 2; assert.ok(Math.abs(share - 0.75) < 0.06, String(share)); assert.ok(Math.abs(uBox[3] / uBox[2] - 0.2) < 1e-6);
  assert.deepEqual(draws(make({}, ent(0, 0, 0), ent(0, 0, 0)), 1000).uBox.slice(2), [100, 50]);
});
void test('以地面為圓心的招抬到身上；本來就有高度的照原樣', () => { const y = o => draws(make(o, ent(0, 0, 0), ent(0, 0, 0)), 1000).uBox[1]; assert.equal(y({ y: 0 }), 40); assert.equal(y({ y: 70 }), 70); assert.equal(y({ mode: 7, y: 70 }), 110); });
void test('顏色：沒給就是原樣；給了照過了幾毫秒算（喝藥水的光 odin-potion-fx.mjs）', () => { assert.deepEqual(draws(make({}, ent(0, 0, 0), ent(0, 0, 0)), 1010).uTint, [1, 1, 1, 1]); const m = make({}, ent(0, 0, 0), ent(0, 0, 0)); m.tint = t => [t, 0, 0, 1]; assert.deepEqual(draws(m, 1010).uTint, [10, 0, 0, 1]); assert.ok(read('odin-hero-moves.mjs').includes('texture(uSheet, vUv) * uTint')); });
void test('在鏡頭後面的不畫', () => { assert.equal(draws(make({}, ent(0, 40, 0), ent(0, 40, 0)), 1000).drawn, undefined); });
void test('私有圖清單和招式表是同一批：雜湊前 12 碼就是網址的版本', () => {
  const list = JSON.parse(readFileSync(new URL('../docs/project-control/odin-tw-hero-moves-v1-private-assets.json', import.meta.url), 'utf8')), sha = Object.fromEntries(list.files.map(f => [f.path, f.sha256.slice(0, 12)]));
  assert.equal(list.files.length, 28); for (const h of Object.values(table.heroes)) { assert.equal(sha[`${h.sheet}.astc.gz`], h.astc); assert.equal(sha[`${h.sheet}.webp`], h.webp); }
});
void test('舞台接線：先換事件、再給橫幅和 Legacy、最後補動作；著色器在載入畫面就編好', () => {
  const s = read('odin-rbl-stage.mjs'), f = read('odin-rbl-effect-free.mjs');
  assert.ok(s.includes('const shown = packets.feed(one); heroMoves.after(one); return shown;') && s.includes('const one = heroMoves.before(event); return heroField ? heroField.draw(one, show) : show(one);')); assert.ok(f.includes('RsmEffect, HeroMove]') && f.includes('HeroMove.compile = '));
});
