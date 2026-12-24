#!/usr/bin/env node
// G8L-211 畫面人數天花板（odin-crowd-gate.mjs）。假伺服器丟事件，假 Legacy 照事件記下畫面裡有誰、什麼樣子，每一格比：
//   1. 沒超過上限：每個事件原封不動（同一個物件）、當下就交出去，每格沒有多的事，沒有人的影子被動到。
//   2. 500 個玩家＋60 隻怪＋NPC 同時出現、到處走、主角穿過人群：畫面裡的總數、玩家數從來不超過上限（永遠畫的不算超過），一格最多排隊進來 1 個，換圖那一批一開始就是近的先，停下來之後留下的就是最近的那些。
//   3. 等的那段時間走了路、換了裝、上了狀態、坐下、扣了血：進場那一刻的樣子和一直都在畫面裡的一模一樣；沒進來的一個事件都不漏給 Legacy。
//   4. 自己、打的目標、打我的、王、NPC 當下就在（被擋著的一開打就補上）；被擋著的人挨打、死掉、離場不留數字與殘影，斷界的總傷害照伺服器的收據；空出名額、人走近了自己補進來；
//   5. 斷界打到的（伺服器收據的名單）出招後一秒內全部畫出來、留到倒下，降到最低級也一樣；讓位的是最外圍的，總數不超過上限。
//      room() 是「自己加的路人最多幾位」：伺服器的人（含在等的）一多就變少，路人先讓位；平衡器降級會收、升回來會補；外圈的影子只在有人等的時候收，之後還原。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { planNumbers, strikeReceipt } from '../ops/ro-stack/dashboard/odin-strike-numbers.mjs';

const GATE = readFileSync(new URL('../ops/ro-stack/dashboard/odin-crowd-gate.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n'); let seq = 0;
const load = code => import(`data:text/javascript;base64,${Buffer.from(`${code}\n// ${++seq}`).toString('base64')}`);
const { CROWD } = await load(GATE), random = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ME = 10, BOSS = 1038;

// ---- 假 Legacy：照事件記下每個人的樣子（odin-rbl-feed.mjs ROUTES 用到的那些欄位）
const looks = e => ({ kd: e.kd, cls: e.cls, look: e.look ?? null, hp: e.hp ?? null, opt: e.opt ?? 0, st: e.st ?? 0, x: e.x, y: e.y, w: e.w ? { ...e.w } : null, since: 0, dir: e.dir, body: 0, sc: new Set(), hat: new Set(), pet: null });
function apply(all, e, t) {
  if (e.e === 'in') { all.set(e.id, { ...looks(e), since: t }); return; } if (e.e === 'out') { all.delete(e.id); return; }
  if (e.e === 'act') { const q = all.get(e.s); if (q && e.ty === 2) q.st = 2; else if (q && e.ty === 3) q.st = 0; return; } const q = all.get(e.id); if (!q) return;
  if (e.e === 'mv') Object.assign(q, { x: e.fx, y: e.fy, w: { tx: e.tx, ty: e.ty, t0: e.t0 }, since: t }); else if (e.e === 'stop') Object.assign(q, { x: e.x, y: e.y, w: null }); else if (e.e === 'hp') q.hp = e.hp; else if (e.e === 'look') q.look = e.look;
  else if (e.e === 'opt') { q.opt = e.effect; q.body = e.body; } else if (e.e === 'sc') q.sc[e.on ? 'add' : 'delete'](e.type); else if (e.e === 'hat') for (const k of e.ids) q.hat[e.on ? 'add' : 'delete'](k); else if (e.e === 'petstate') q.pet = e.v;
}
const where = q => (q.w ? [q.w.tx, q.w.ty] : [q.x, q.y]), form = q => JSON.stringify([q.kd, q.cls, q.look, q.hp, q.opt, q.st, ...where(q), q.body, [...q.sc].sort((a, b) => a - b), [...q.hat].sort((a, b) => a - b), q.pet]);
// ---- 一場：n 個玩家、怪、NPC 站在主角四周；script(第幾格, 工具) 加戲
async function run({ gate = GATE, people = 0, mobs = 0, npcs = 0, frames = 600, seed = 5, script = () => {}, walk = false, whole = true, busy = 0.3, level = () => 0 }) {
  const { createCrowdGate } = await load(gate), R = random(seed), at = [100, 100], real = new Map(), drawn = new Map(), plain = new Set(), W = { real, drawn, plain, at, most: 0, folk: 0, same: true, extra: 0, came: [] }; let t = 5000, i = 0, batch = null;
  const g = W.gate = createCrowdGate({ self: () => ME, hero: () => at, level: () => level(i), elite: job => job === BOSS, guild: () => 7, plain(id, on) { assert.ok(drawn.has(id), '不在畫面裡的人被動了影子'); plain[on ? 'add' : 'delete'](id); }, now: () => t });
  const hand = (list, queued) => { let n = 0; for (const e of list) { if (e.e === 'in') { assert.ok(!drawn.has(e.id) || !queued, `${e.id} 進來兩次`); n++; } else if (e.e !== 'act' && e.id !== undefined && e.id !== ME) assert.ok(drawn.has(e.id), `${e.id} 不在畫面裡還收到 ${e.e}`); if (e.t) assert.ok(e.t === ME || drawn.has(e.t), `${e.e} 打在沒畫出來的 ${e.t} 身上`); apply(drawn, e, t); if (e.e === 'in' && queued) W.came.push(e); if (e.e === 'out') plain.delete(e.id); } return n; };
  const send = e => { if (batch) { batch.push(e); return []; } e.at = t; apply(real, e, t); const out = g.pass(e); if (out.length !== 1 || out[0] !== e) W.same = false; hand(out, false); return out; };
  const spot = r => [at[0] + Math.round((R() * 2 - 1) * r), at[1] + Math.round((R() * 2 - 1) * r)], born = (id, kd, more = {}) => { const [x, y] = spot(14); send({ e: 'in', id, kd, cls: kd === 'mob' ? 1002 : kd === 'npc' ? 46 : 4008, x, y, dir: 4, st: 0, spd: 150, opt: 0, lv: 50, src: 'sight', hp: 100, mhp: 100, ...(kd === 'pc' ? { look: [4008, 1, 2, 0, 0, id, 0, 0, 0, 0, 1, 0] } : {}), ...more }); };
  batch = []; for (let k = 0; k < npcs; k++) born(100 + k, 'npc'); for (let k = 0; k < Math.max(people, mobs); k++) { if (k < people) born(1000 + k, 'pc'); if (k < mobs) born(5000 + k, 'mob'); }
  const all = batch; batch = null; if (whole) g.expect(all); for (const e of all) send(e); // whole：換圖載好一次補上的那一批；不是就一筆一筆即時來
  const tools = { send, born, at, R, W, level };
  for (i = 0; i < frames; i++) {
    t += 16; script(i, tools); const ids = [...real.keys()];
    if (busy && R() < busy) for (let k = 0; k < 4; k++) {
      const id = ids[Math.floor(R() * ids.length)], q = real.get(id), a = R(); if (!q || q.kd === 'npc') continue;
      if (a < 0.5) { const [tx, ty] = spot(14), [fx, fy] = where(q); send({ e: 'mv', id, fx, fy, tx, ty, t0: t, spd: 150 }); } else if (a < 0.58) send({ e: 'stop', id, x: q.x, y: q.y }); // 走到一半被叫停：停在原地，不是要去的地方
      else if (a < 0.66) send({ e: 'hp', id, hp: Math.floor(R() * 90), mhp: 100 });
      else if (a < 0.74 && q.look) send({ e: 'look', id, look: q.look.map((v, j) => (j === 5 ? Math.floor(R() * 99) : v)) }); else if (a < 0.8) send({ e: 'sc', id, type: 1 + Math.floor(R() * 2), on: R() < 0.5 ? 1 : 0 }); else if (a < 0.85) send({ e: 'hat', id, on: R() < 0.5 ? 1 : 0, ids: [1 + Math.floor(R() * 2), 9] });
      else if (a < 0.9) send({ e: 'act', s: id, t: 0, ty: R() < 0.5 ? 2 : 3 }); else if (a < 0.94) send({ e: 'opt', id, body: Math.floor(R() * 2), health: 0, effect: Math.floor(R() * 2) * 64 }); else if (a < 0.97) send({ e: 'petstate', id, ty: 3, v: Math.floor(R() * 5) }); else { send({ e: 'out', id, why: 0 }); born(id, q.kd); }
    }
    if (walk && i % 9 === 0) { at[0] += i % 900 < 450 ? 1 : -1; const away = [...real].filter(([, q]) => Math.max(Math.abs(where(q)[0] - at[0]), Math.abs(where(q)[1] - at[1])) > 15); for (const [id, q] of away) { send({ e: 'out', id, why: 0 }); born(id, q.kd); } }
    const more = g.admit(), n = hand(more, true); for (const e of more) if (e.e === 'out') assert.equal(e.soon, true, '讓位的要快點淡掉'); if (more.length) W.extra++; W.each = Math.max(W.each ?? 0, n);
    // 每一格：畫面裡的人和伺服器說的一模一樣；人數不超過上限
    const c = { all: CROWD.most[level(i)], pc: CROWD.people[level(i)] }, folk = [...drawn.values()].filter(q => q.kd === 'pc').length; W.most = Math.max(W.most, drawn.size - c.all); W.folk = Math.max(W.folk, folk - c.pc);
    for (const [id, q] of drawn) { const want = real.get(id); assert.ok(want, `第 ${i} 格 ${id} 早就離開了還在畫面裡`); assert.equal(form(q), form(want), `第 ${i} 格 ${id} 的樣子`); if (q.w && want.w) assert.deepEqual([q.x, q.y, q.w], [want.x, want.y, want.w], `第 ${i} 格 ${id} 走到一半`); }
    const k = g.counts(); assert.deepEqual([k.shown, k.people, k.waiting, k.plain], [drawn.size, folk, real.size - drawn.size, plain.size], `第 ${i} 格 數目`); const men = [...real.values()].filter(q => q.kd === 'pc').length; assert.deepEqual([g.room(), g.room('mob')], [Math.max(0, Math.min(c.all - real.size, c.pc - men)), Math.max(0, c.all - (real.size - men) - Math.min(men, c.pc))], `第 ${i} 格 路人還能有幾位`);
  }
  const d = q => Math.max(Math.abs(where(q)[0] - at[0]), Math.abs(where(q)[1] - at[1])); W.gapOf = kd => { const [a, b] = [[...drawn], [...real].filter(([id]) => !drawn.has(id))].map(L => L.filter(([, q]) => q.kd === kd).map(([, q]) => d(q))); return Math.max(-1, ...a) - Math.min(99, ...b); };
  return W;
}

// ---- 規則（變異也跑這幾條）
const RULES = {
  平常(o) { return (async () => { const w = await run({ ...o, people: 40, mobs: 20, npcs: 10, frames: 300 }); assert.ok(w.same, '沒超過上限，事件被動過'); assert.equal(w.extra, 0, '沒超過上限，每格多了事'); assert.equal(w.plain.size, 0); assert.equal(w.drawn.size, w.real.size); })(); },
  async 人潮(o) {
    const w = await run({ ...o, people: 500, mobs: 60, npcs: 20, frames: 900, script: (i, { W }) => { if (i === 0) assert.equal(W.drawn.size, 20, `第一格就放進 ${W.drawn.size} 個`); if (i === 20) { const d = L => L.map(e => Math.max(Math.abs(e.x - 100), Math.abs(e.y - 100))); assert.ok(Math.max(...d(W.came)) <= 4, `先進來的不是近的：${d(W.came)}`); } } });
    assert.ok(w.most <= 0 && w.folk <= 0, `超過上限 ${w.most}、玩家超過 ${w.folk}`); assert.ok(w.each <= CROWD.each, `一格排隊進來 ${w.each} 個`); assert.equal(w.gate.counts().people, CROWD.people[0], '玩家的名額沒用滿'); assert.equal(w.drawn.size, CROWD.most[0], '總名額沒用滿');
    const still = await run({ ...o, people: 500, mobs: 60, npcs: 20, frames: 900, busy: 0, whole: false }); for (const kd of ['pc', 'mob']) assert.ok(still.gapOf(kd) <= CROWD.gap, `${kd}：留著的比等著的遠 ${still.gapOf(kd)} 格`); assert.ok(still.plain.size > 20 && still.plain.size < 50, `外圈收影子的 ${still.plain.size} 個`);
    const d = [...still.drawn].filter(([, q]) => q.kd !== 'npc').map(([id, q]) => [Math.max(Math.abs(q.x - 100), Math.abs(q.y - 100)), still.plain.has(id)]); assert.ok(Math.min(...d.filter(([, p]) => p).map(([k]) => k)) >= Math.max(...d.filter(([, p]) => !p).map(([k]) => k)) - 2, '收影子的不是外圈');
  },
  async 穿過(o) { for (const seed of [2, 5]) { const w = await run({ ...o, seed, people: 300, mobs: 40, npcs: 5, frames: 1200, walk: true, busy: 0.9 }); assert.ok(w.most <= 0 && w.folk <= 0, `超過上限 ${w.most}、${w.folk}`); assert.ok(w.gate.counts().people >= CROWD.people[0] - 6, `走著走著人變少了：${w.gate.counts().people}`); assert.ok(w.gapOf('pc') <= CROWD.gap + 4, `走過去之後，遠的還在、近的沒進來（差 ${w.gapOf('pc')} 格）`); } },
  async 永遠(o) {
    let foe = 0; await run({ ...o, people: 400, mobs: 80, npcs: 30, frames: 400, busy: 0, script(i, { send, born, W }) {
      if (i === 60) { born(9000, 'mob', { cls: BOSS, x: 114, y: 114 }); assert.ok(W.drawn.has(9000), '王沒有當下進來'); } if (i === 60) for (let k = 0; k < 30; k++) assert.ok(W.drawn.has(100 + k), 'NPC 不見了');
      if (i === 100) { foe = [...W.real].filter(([id, q]) => q.kd === 'mob' && !W.drawn.has(id)).at(-1)?.[0] ?? [...W.real].filter(([id]) => !W.drawn.has(id)).at(-1)[0]; send({ e: 'act', s: foe, t: ME, ty: 0, dmg: 5 }); assert.ok(W.drawn.has(foe), '打主角的沒有當下進來'); } if (i > 100 && i < 100 + CROWD.hotMs / 16 - 5) assert.ok(W.drawn.has(foe) && W.drawn.has(9000), `第 ${i} 格 交手中的、王不見了`);
      if (i === 120) { const p = [...W.real].filter(([id, q]) => q.kd === 'pc' && !W.drawn.has(id)).at(-1)[0]; send({ e: 'skl', s: ME, t: p, sk: 28, dmg: 0 }); assert.ok(W.drawn.has(p), '主角放技能的對象沒有當下進來'); W.pal = p; } if (i > 120 && i < 300) assert.ok(W.drawn.has(W.pal), '主角剛碰過的人不見了');
      if (i === 10) for (const e of [{ e: 'mv', id: ME, fx: 100, fy: 100, tx: 101, ty: 100, t0: 1, spd: 150 }, { e: 'hp', id: ME, hp: 1, mhp: 2 }]) assert.equal(send(e)[0], e, '自己的事件被動過');
      const out = kd => [...W.real].filter(([id, q]) => q.kd === kd && !W.drawn.has(id)).map(([id]) => id);
      if (i === 200) { const m = out('mob')[0] ?? out('pc')[0]; send({ e: 'act', s: ME, t: m, ty: 0, dmg: 9 }); assert.ok(W.drawn.has(m), '主角打的目標沒有當下補上'); W.prey = m; } if (i > 200 && i < 400) assert.ok(W.drawn.has(W.prey), '正在打的目標不見了');
      if (i === 210) { // 被擋著的人挨別人打、被詠唱、死掉
        const [m, n] = out('pc').slice(-2), by = [...W.drawn].find(([, q]) => q.kd === 'pc')[0]; for (const e of ['skl', 'act']) assert.deepEqual(send({ e, s: by, t: m, sk: 129, ty: 0, dmg: 70, div: 5 }), [], `${e} 打在被擋著的人身上還交出去`); const c = send({ e: 'cast', s: by, t: m, sk: 19, ms: 500 }); assert.deepEqual([c.length, c[0].t, c[0].s], [1, 0, by], '詠唱照演，只是沒有對象');
        assert.equal(send({ e: 'skl', s: m, t: by, sk: 19, dmg: 70, div: 1 }).length, 1, '被擋著的人打別人，數字照出'); const was = W.gate.counts().waiting; assert.deepEqual(send({ e: 'out', id: n, why: 1 }), [], '被擋著的死掉不用演'); assert.equal(W.gate.counts().waiting, was - 1); W.gone = n;
        const got = strikeReceipt({ ids: [by, m], hits: Buffer.from(Array.from({ length: 60 }, (_, k) => (k % 3 === 2 ? 7 : 0))).toString('base64'), crit: [0, 0], total: 140 }), { list: plan } = planNumbers(got, [{ id: by, x: 0, y: 0, u: 0.5 }], Object.assign(() => 0.5, { in: a => a }), { roll: 1000 }); assert.equal(got.total, 140, '斷界的總傷害照伺服器的收據'); assert.ok(plan.length > 0 && plan.every(q => q.id === by), '沒畫出來的怪留下孤兒數字');
      } if (i > 210) assert.ok(!W.drawn.has(W.gone), '死掉的又跑進來');
      if (i === 250) { for (const id of [...W.drawn].filter(([, q]) => q.kd === 'pc').slice(0, 10).map(([id]) => id)) send({ e: 'out', id, why: 0 }); assert.ok(W.gate.counts().people <= CROWD.people[0] - 9); } if (i === 275) assert.ok(W.gate.counts().shown >= CROWD.most[0], `空出十個名額，半秒內沒有補滿：${W.gate.counts().shown}`);
      if (i === 350) { send({ e: 'out', id: [...W.drawn].find(([, q]) => q.kd === 'pc')[0], why: 0 }); born(9100, 'pc', { x: 114, y: 86 }); assert.ok(!W.drawn.has(9100), '有人在等，遠處新來的插隊'); }
    } });
    const w = await run({ ...o, people: 300, frames: 900, busy: 0, script(i, { born }) { if (i === 0) for (let k = 0; k < 40; k++) born(3000 + k, 'pc', { gu: 7, x: 100 + (k % 2 ? 10 : -10), y: 100 }); } }); assert.ok([...w.drawn.keys()].filter(id => id >= 3000 && id < 3040).length >= CROWD.people[0] / 3, '同公會的沒有優先');
  },
  async 降級(o) {
    const level = i => (i < 200 ? 0 : i < 700 ? 4 : 0), w = await run({ ...o, people: 200, mobs: 60, npcs: 10, frames: 1100, level: i => level(i), busy: 0.1, script(i, { W }) { if (i === 600) { const c = W.gate.counts(); assert.ok(c.shown <= CROWD.most[4] && c.people <= CROWD.people[4], `降到最低還有 ${c.shown} 個、玩家 ${c.people} 個`); } } }); const c = w.gate.counts(); assert.equal(c.shown, CROWD.most[0], '升回來沒有補滿'); assert.equal(c.people, CROWD.people[0]);
    const few = await run({ ...o, people: CROWD.people[0] - 2, frames: 700, busy: 0, level: i => (i < 100 ? 0 : 4), script() {} }); assert.equal(few.gate.counts().people, CROWD.people[4], '總數沒超過、只有玩家超過也要收');
  },
  async 斷界(o) {
    let missed = 0; for (const [mobs, people, lv] of [[135, 20, 0], [200, 40, 0], [90, 10, 3], [60, 15, 4], [90, 0, 4]]) {
      let hit = []; const w = await run({ ...o, people, mobs, frames: 1000, busy: 0, whole: false, level: () => lv, script(i, { W }) {
        if (i === 300) { hit = [...W.real].filter(([, q]) => q.kd === 'mob').map(([id, q]) => [Math.max(Math.abs(q.x - 100), Math.abs(q.y - 100)), id]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, 60).map(([, id]) => id); missed += hit.filter(id => !W.drawn.has(id)).length; W.gate.hit([...hit, 999999]); }
        if (i >= 362 && i < 300 + CROWD.strikeMs / 16 - 5) assert.equal(hit.filter(id => !W.drawn.has(id)).length, 0, `怪 ${mobs}、玩家 ${people}、第 ${lv} 級、第 ${i} 格：打到卻沒畫出來`);
      } }); assert.ok(w.most <= 0, `超過上限 ${w.most}`);
    } assert.ok(missed > 0, '出招前沒有排在隊外的：這一條等於沒測');
  },
  async 散場(o) { const w = await run({ ...o, people: 120, mobs: 40, npcs: 10, frames: 900, busy: 0, script(i, { send, W }) { if (i === 300) { assert.ok(W.plain.size > 10, '有人在等，外圈沒收影子'); for (const id of W.real.keys()) if (id >= 1030 && id < 2000) send({ e: 'out', id, why: 0 }); } if (i === 330) assert.ok(W.plain.size > 0, '人剛散就全部跳回來'); } }); assert.equal(w.plain.size, 0, '人散了影子沒還'); assert.equal(w.drawn.size, w.real.size, '人散了還有人沒進來'); },
};
void test('平常人數：事件原封不動', () => RULES.平常({}));
void test('舞台接上了：每個事件先過天花板，讓位的人先抓住再送離場（原廠一收到離場就把編號改成 -1，之後用編號找不到人）', () => {
  const stage = readFileSync(new URL('../ops/ro-stack/dashboard/odin-rbl-stage.mjs', import.meta.url), 'utf8'); for (const want of ['crowd.pass(event).flatMap(one => gate.pass(one))', 'const e = event.soon ? EntityManager.get(event.id) : null; give(event); if (e?.remove_tick) e.remove_delay = CROWD.fadeMs;', 'for (const one of crowd.admit()) for (const event of gate.pass(one)) yieldTo(event);', 'crowd.expect(events);', 'hit: ids => crowd.hit(ids)', 'strikeHit: ids => feed?.hit(ids)']) assert.equal(stage.split(want).length, 2, want);
  assert.match(readFileSync(new URL('../ops/ro-stack/dashboard/vendor/rbl/Renderer/Entity/Entity.js', import.meta.url), 'utf8'), /clean\(\) \{[\s\S]*?this\.GID = -1;/, '原廠離場就改編號');
});
for (const k of ['人潮', '穿過', '永遠', '降級', '斷界', '散場']) void test(`${k}：不超過上限、近的先、樣子不差`, { timeout: 60000 }, () => RULES[k]({}));
void test('變異：每一條改壞都抓得到', { timeout: 300000 }, async t => {
  for (const [rule, name, from, to] of [
    ['人潮', '沒有上限', 'size.all < c.all && (', '('], ['人潮', '玩家沒有自己的上限', 'size.pc < c.pc', 'true'], ['人潮', '一格放完', 'n < CROWD.each', 'n < 999'], ['人潮', '不照遠近排', 'queue.sort((a, b) => a.d - b.d); ', 'queue.sort((a, b) => b.d - a.d); '], ['人潮', '不換掉遠的', 'if (i < 0 || (q.d', 'if (true || (q.d'], ['人潮', '玩家換不進來就連怪也擋', 'if (!tight) break; shut = true;', 'if (all >= c.all) break; shut = true;'],
    ['人潮', '換圖那一批先塞滿再換', 'crush = all > c.all || pc > c.pc;', ''], ['人潮', '收影子收到近的', 'i >= near + 5', 'i < near'], ['永遠', '有人等時新來的插隊', 'waiting === 1 && ', ''], ['人潮', '沒進來的事件也送出去', 'follow(r, event, t); return r.shown ? [event] : [];', 'follow(r, event, t); return [event];'],
    ['人潮', '走路沒跟到', "if (event.e === 'mv')", "if (event.e === 'x')"], ['穿過', '停下沒跟到', "event.e === 'stop' || event.e === 'slide'", "event.e === 'x'"], ['穿過', '血量沒跟到', 'q.hp = event.hp;', ''], ['穿過', '換裝沒跟到', 'q.look = event.look;', ';'], ['穿過', '姿態沒跟到', "more.set('opt', event);", ''], ['穿過', '狀態沒跟到', 'more.set(`sc${event.type}`, event)', '0'], ['穿過', '狀態結束沒跟到', 'more.delete(`sc${event.type}`)', '0'],
    ['穿過', '頭頂特效沒跟到', 'more.set(`hat${k}`, { ...event, ids: [k] })', '0'], ['穿過', '寵物配件沒跟到', 'more.set(`pet${event.ty}`, event)', '0'], ['穿過', '坐下沒跟到', 'if (r) r.is.st = event.ty === 2 ? 2 : 0;', ''], ['穿過', '等的人離開了沒刪', 'known.delete(id); if (!r.shown)', 'if (r.shown) known.delete(id); if (!r.shown)'], ['穿過', '頭頂特效結束沒跟到', 'more.delete(`hat${k}`)', '0'], ['穿過', '舊紀錄還在排隊', 'known.get(r.is.id) !== r || ', ''],
    ['穿過', '走開了不讓位', 'if (t - looked >= CROWD.everyMs)', 'if (looked < 0)'], ['永遠', '王要排隊', "(r.is.kd === 'mob' && elite(r.is.cls))", 'false'], ['永遠', 'NPC 要排隊', "r.is.kd === 'npc' || ", ''], ['永遠', '交手的要排隊', 'if (!foe.shown) return [...enter(foe, t), event];', ''], ['永遠', '打在被擋著的人身上也交出去', "if (e === 'skl' || e === 'act') return NONE;", ''], ['永遠', '詠唱對著沒畫出來的人', "if (e === 'cast') return [{ ...event, t: 0 }];", ''], ['平常', '路人不受玩家的上限管', "kind === 'pc' ? c.pc - pc : Infinity", 'Infinity'], ['降級', '名額滿了還在等的玩家，也算占了怪的位子', 'Math.min(pc, c.pc)', 'pc'], ['人潮', '名額只看畫面裡的，不看還在等的怪', 'known.size - pc + Math.min(pc, c.pc)', 'size.all - 3'], ['永遠', '交手的馬上被換掉', 'foe.hot = t + CROWD.hotMs;', ''], ['永遠', '同公會不優先', 'CROWD.kin : 0', '0 : 0'],
    ['斷界', '斷界打到的沒有補進來', 'r.hot = Math.max(r.hot, t + CROWD.strikeMs);', ';'], ['斷界', '還沒倒就讓位', 'strikeMs: 12000', 'strikeMs: 3000 + 0 * 12000'], ['降級', '降級不收', 'while (out.length < CROWD.swaps && (size.all > c.all || size.pc > c.pc))', 'while (false)'], ['降級', '只有玩家超過不收', ' && size.pc <= c.pc) {', ') {'], ['散場', '影子不還', 'for (const id of dim) shade(known.get(id), false);', ''], ['散場', '影子馬上全部還', 't - calm > CROWD.calmMs', 'true'], ['平常', '平常也收影子', 'if (!waiting && size.all <= c.all && size.pc <= c.pc) {', 'if (false) {'],
    ['人潮', '讓位的慢慢淡', ', soon: true }', ' }'], ['平常', '每次都抄一份', 'enter(r, t); return [event]; } return [];', 'return enter(r, t); } return [];'],
  ]) {
    assert.equal(GATE.split(from).length, 2, `變異的錨點不是剛好一次：${from}`); await assert.rejects(async () => RULES[rule]({ gate: GATE.replace(from, () => to) }), e => { assert.equal(e.name, 'AssertionError', `${name}：${e.stack}`); t.diagnostic(`${name} → ${e.message.split(/\n/)[0].slice(0, 100)}`); return true; }, `沒抓到：${name}`);
  }
});
