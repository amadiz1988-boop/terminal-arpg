// G8L-211 會生活的城鎮：和 Legacy 交接的那一層（odin-town-life.mjs）。假的人物清單、真的進場閘門（odin-tw-chatter.mjs createTwGate）、真的資料與行程、自己的時鐘。
// ★必過：同一位任何時刻恰好一個（行程說在屋裡、或離主角太遠時才可以沒有）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { GAME_DAY, GAME_EPOCH, serverNow } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { HUB_NPCS } from '../ops/ro-stack/dashboard/odin-hub-npcs.mjs';
import { LIFE, createTownLife, lifeChoice } from '../ops/ro-stack/dashboard/odin-town-life.mjs';
import { createTwGate } from '../ops/ro-stack/dashboard/odin-tw-chatter.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const data = JSON.parse(readFileSync(join(import.meta.dirname, '../public/ro/data/town-life/g8l_hub.json'), 'utf8')), HOUR = GAME_DAY / 24, SIGHT = 14, SERVER0 = 110000000;
const at = (hour, day = 4000) => GAME_EPOCH + day * GAME_DAY + hour * HOUR, settle = () => new Promise(r => setImmediate(r));
const file = () => structuredClone(data);

// 一座假的舞台：ents＝Legacy 的人物（編號 → 人）、伺服器照主角位置送 in／out、life 接法同 odin-rbl-stage.mjs
function world({ hour = 10, load = () => file(), clock = true, seats = () => Infinity, decodeMs = 40, broken = null, hero = HUB_NPCS.arrival } = {}) {
  const w = { ms: 1000, server: at(hour), clock, ents: new Map(), me: [...hero], seen: new Set(), log: [], loads: 0, decodes: [], ready: new Set(), idles: [], warned: [], frames: 0 };
  const npcs = HUB_NPCS.npcs.map(([cls, x, y], i) => ({ id: SERVER0 + i, cls, x, y }));
  const make = e => { w.ents.set(e.id, { GID: e.id, job: e.cls, position: [e.x, e.y, 0], direction: 0, action: 0, animation: { tick: 0 }, walk: { dist: 0 }, effectColor: [1, 1, 1, 1], setAction(o) { this.action = o.action; this.next = o.next; } }); };
  const packets = e => { w.log.push(e); if (e.e === 'in') { if (!w.ents.has(e.id)) make(e); } else if (e.e === 'out') w.ents.delete(e.id); return true; };
  let gate = createTwGate({ hero: () => ({ position: w.me }), loaded: () => true }), inMap = false;
  w.life = createTownLife({ clock: () => (w.clock ? w.server : null), hero: () => ({ position: w.me }), get: id => { if (broken && w.frames > 60) { broken = null; throw new Error('壞掉'); } return w.ents.get(id) ?? null; }, drop: id => w.ents.delete(id), emit: e => inMap && packets(e),
    evict: id => { gate.pass({ e: 'out', id }); w.ents.delete(id); }, restore: packets, height: () => 0, path: cls => `look${cls}`, loaded: cls => w.ready.has(cls),
    decode: (cls, done) => w.decodes.push({ cls, due: w.ms + decodeMs, done }), seats, idle: fn => w.idles.push(fn), load: async map => { w.loads++; return load(map); }, now: () => w.ms, warn: (...a) => w.warned.push(a) });
  const send = e => { if (!w.life.take(e)) for (const one of gate.pass(e)) packets(one); };
  w.sight = () => { for (const n of npcs) { const near = Math.max(Math.abs(n.x - w.me[0]), Math.abs(n.y - w.me[1])) <= SIGHT; if (near === w.seen.has(n.id)) continue; if (near) w.seen.add(n.id); else w.seen.delete(n.id); send(near ? { e: 'in', kd: 'npc', ...n } : { e: 'out', id: n.id, why: 0 }); } };
  w.base = (map = 'g8l_hub') => { w.ents.clear(); gate = createTwGate({ hero: () => ({ position: w.me }), loaded: () => true }); w.seen = new Set(); inMap = map === 'g8l_hub'; w.life.enter(map); if (inMap) w.sight(); }; // 進圖、同圖傳送、視野整批重送（REBASE）：Legacy 先清光，再收一份新的
  w.leave = () => { w.life.clear(); w.ents.clear(); inMap = false; }; // 離開世界樹、關眼
  w.frame = (step = 50, real = step) => { w.ms += step; w.server += real; w.frames++; for (const d of w.decodes.splice(0)) if (d.due <= w.ms) { w.ready.add(d.cls); d.done(); } else w.decodes.push(d); for (const f of w.idles.splice(0)) f(); if (inMap) { w.life.frame(); for (const e of gate.admit(w.ms)) packets(e); } };
  w.run = (secs, check = true, step = 50) => { for (let k = 0; k < secs * 1000 / step; k++) { w.frame(step); if (check) w.one(); } };
  // 恰好一個：伺服器那一位＋照行程走的那一位，加起來最多 1；該看得到的時候剛好 1
  w.one = (strict = false) => {
    const d = w.life.diagnostics();
    for (const p of d.people) {
      const still = npcs.find(n => n.cls === p.id), n = Number(w.ents.has(still.id)) + Number(w.ents.has(p.gid)); assert.ok(n <= 1, `${p.id} 出現 ${n} 個`);
      if (!strict || p.inside) continue;
      const near = p.own ? Math.max(Math.abs(p.x - w.me[0]), Math.abs(p.y - w.me[1])) <= LIFE.near - 1 : w.seen.has(still.id); if (near) assert.equal(n, 1, `${p.id} 該在卻沒有（${p.own ? '照行程' : '站原位'}）`);
    }
  };
  w.walkers = () => w.life.diagnostics().people.filter(p => p.on).length;
  return w;
}

void test('開關：沒寫＝開；?life=old 關、記在裝置上；?life=new 再打開；不給存也不會壞', () => {
  const mem = new Map(), store = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  assert.equal(lifeChoice('', store), true); assert.equal(lifeChoice('?life=old', store), false); assert.equal(lifeChoice('', store), false); assert.equal(lifeChoice('?life=new', store), true); assert.equal(lifeChoice('', store), true);
  const locked = { getItem() { throw new Error('無痕'); }, setItem() { throw new Error('無痕'); } }; assert.equal(lifeChoice('', locked), true); assert.equal(lifeChoice('?life=old', locked), false);
});

void test('不是名單上的事件（打鬥只有 s、t，沒有 id；怪、玩家）一律放過，資料到了沒都一樣', async () => {
  for (const load of [undefined, () => Promise.reject(new Error('404'))]) {
    const w = world(load ? { load } : {}); for (const e of [{ e: 'act', s: 150000, t: 7, dmg: 5 }, { e: 'mv', id: 7 }, { e: 'out', id: 7 }]) assert.equal(w.life.take(e), false, JSON.stringify(e));
    await settle(); for (const map of ['prt_fild08', 'g8l_hub']) { w.life.enter(map); assert.equal(w.life.take({ e: 'act', s: 150000, t: 7, dmg: 5 }), false, map); }
  }
});

void test('剛進地圖：資料先到。畫面出來時人就在該在的位置，伺服器送的那幾位收著不畫；一路走動、進屋出屋都恰好一個', async () => {
  const w = world(); await settle(); w.base(); assert.equal(w.life.waiting(), true, '載入畫面等人到齊'); for (let k = 0; k < 40; k++) { w.frame(); w.one(); }
  assert.equal(w.life.waiting(), false); w.one(true); assert.ok(w.walkers() >= 6, `畫面上 ${w.walkers()} 位`); assert.equal(w.loads, 1);
  for (let k = 0; k < 90; k++) { w.run(2); w.one(true); }
  assert.ok(w.log.some(e => e.e === 'emo'), '有人說話'); assert.ok(w.log.every(e => ['in', 'out', 'emo'].includes(e.e)), '只有給畫面的事件');
});

void test('伺服器進場事件比路線檔早到（或晚到）：先照舊站著，等行程也說他站在原位（或看不到他）才換手，不會少也不會多', async () => {
  let give = null; const w = world({ hour: 0.2, load: () => new Promise(r => { give = () => r(file()); }) }); await settle(); w.base(); w.run(3); assert.equal(w.walkers(), 0); assert.equal([...w.ents.values()].filter(e => e.job >= 19000).length, 21, '都照舊站著');
  give(); await settle(); await settle(); for (let k = 0; k < 60; k++) { w.run(2); w.one(true); }
  assert.ok(w.life.diagnostics().people.filter(p => p.own).length >= 13, '清晨大家都在原位：陸續換手');
  const noon = world({ hour: 14, load: () => new Promise(r => { give = () => r(file()); }) }); await settle(); noon.base(); noon.run(1); give(); await settle(); await settle(); for (let k = 0; k < 120; k++) { noon.run(2); noon.one(true); } // 下午：人在外面的，原位那一位先不動
});

void test('視野整批重送、關眼再開、斷線重連、離開再回來、主角走遠再走回來：每一次都恰好一個', async () => {
  const w = world({ hour: 11 }); await settle(); w.base(); w.run(5);
  for (let k = 0; k < 6; k++) { w.base(); w.run(0.5); w.one(); w.run(4); w.one(true); } // REBASE、同圖傳送
  for (let k = 0; k < 3; k++) { w.leave(); w.ms += 60000; w.server += 60000; w.base(); w.run(4); w.one(true); } // 關眼、重連
  w.leave(); w.base('prt_fild08'); w.run(3); assert.equal(w.walkers(), 0); w.ms += 9e5; w.server += 9e5; w.base(); w.run(4); w.one(true);
  for (const [x, y] of [[160, 200], [198, 236], [240, 205], [200, 170]]) { while (w.me[0] !== x || w.me[1] !== y) { w.me[0] += Math.sign(x - w.me[0]); w.me[1] += Math.sign(y - w.me[1]); w.sight(); w.frame(150); w.one(); } w.run(3); w.one(true); }
  const mine = new Set(HUB_NPCS.npcs.flatMap(([cls], i) => (data.cast.some(c => c.id === cls) ? [SERVER0 + i] : []))); assert.equal(w.log.filter(e => mine.has(e.id)).length, 0, '收著的那幾位，伺服器的事件一件都沒漏給畫面');
});

void test('退回：資料抓不到、時鐘沒校正、半路出錯、圖還沒放上去——都變回站在原位的樣子，一個不多一個不少', async () => {
  const none = world({ load: () => { throw new Error('404'); } }); none.base(); await settle(); await settle(); none.run(3); none.one(true); assert.equal(none.walkers(), 0); assert.equal(none.warned.length, 1);
  const bad = world({ load: () => ({ ...file(), nodes: null }) }); await settle(); await settle(); bad.base(); bad.run(3); bad.one(true); assert.equal(bad.walkers(), 0);
  const early = world({ clock: false }); await settle(); early.base(); early.run(3); early.one(true); assert.equal(early.walkers(), 0, '時鐘還沒校正：照舊站著'); early.clock = true; for (let k = 0; k < 40; k++) { early.run(2); early.one(true); }
  const crash = world({ broken: 'get' }); await settle(); crash.base(); crash.run(2); assert.ok(crash.walkers() > 3); crash.run(3, false); assert.equal(crash.life.diagnostics().broken, true); assert.deepEqual([...crash.ents.keys()].toSorted((a, b) => a - b), [...crash.seen].toSorted((a, b) => a - b), '照行程走的全收掉，伺服器視野裡的每一位都在'); assert.equal(crash.warned.length, 1);
  const blank = world({ hour: 9, decodeMs: 0 }); blank.ready.add = () => blank.ready; await settle(); blank.base(); blank.run(20); blank.one(true); assert.equal(blank.walkers(), 0, '走路圖還沒放上去：全部照舊站著');
});

void test('沒人看就不做：關眼、切到背景、離開世界樹——逐格計算、計時器、下載都是 0；回來直接在當下的位置，不從頭播', async t => {
  const timers = ['setTimeout', 'setInterval', 'requestAnimationFrame'].map(k => { const was = globalThis[k]; let n = 0; globalThis[k] = (...a) => { n++; return was?.(...a); }; t.after(() => { globalThis[k] = was; }); return () => n; });
  const w = world({ hour: 12 }); await settle(); w.base(); w.run(6); const still = world({ hour: 12 }); await settle(); still.base(); still.run(6);
  const quiet = why => { const a = w.life.diagnostics().poses, d = w.decodes.length, l = w.loads; for (let k = 0; k < 50; k++) { w.ms += 1000; w.server += 1000; for (const f of w.idles.splice(0)) f(); } assert.deepEqual([w.life.diagnostics().poses - a, w.decodes.length - d, w.loads - l, w.idles.length], [0, 0, 0, 0], why); };
  quiet('切到背景：畫面不叫 frame 就什麼都不做'); w.frame(50); const d = w.life.diagnostics(); still.run(0.05); for (let k = 0; k < 1000; k++) still.frame(50); // 另一位一直看著
  const same = still.life.diagnostics(); assert.ok(Math.abs(same.t - d.t) < 60); for (const [i, p] of d.people.entries()) if (p.on && same.people[i].on) assert.ok(Math.hypot(p.x - same.people[i].x, p.y - same.people[i].y) < 0.3, `${p.id} 回來就在當下的位置`);
  w.one(); w.run(2); w.one(true); w.leave(); assert.equal(w.walkers(), 0); assert.equal(w.ents.size, 0); quiet('關眼、離開世界樹'); w.base('prontera'); for (let k = 0; k < 100; k++) w.life.frame(); quiet('在別的城');
  assert.deepEqual(timers.map(n => n()), [0, 0, 0], '沒有自己的計時器'); assert.equal(w.loads, 1, '資料檔一頁只抓一次');
});

void test('只算看得到的：站定時每格算的人數＝畫面上的人數；名單 15 位或 290 位，每格一樣；跑過整座城、不漏人、不在眼前冒出', async () => {
  const cost = async cast => { const w = world({ hour: 10, load: () => { const f = file(); return { ...f, cast, nodes: [...f.nodes, ...cast.filter(c => c.home.startsWith('遠')).map(c => ({ n: c.home, k: 'home', c: c.at }))] }; } }); await settle(); w.base(); w.run(8, false); const a = w.life.diagnostics().poses, frames = 400; let drawn = 0; for (let k = 0; k < frames; k++) { w.frame(16); drawn += w.walkers(); } return { per: (w.life.diagnostics().poses - a) / frames, drawn: drawn / frames, checks: frames * 16 / LIFE.check }; };
  const small = await cost(file().cast), crowd = Array.from({ length: 275 }, (_, i) => ({ ...file().cast[i % 15], id: 40000 + i, home: `遠${i}`, at: [20 + i % 25 * 3, 20 + Math.floor(i / 25) * 3], fav: [], t: '' })), big = await cost([...file().cast, ...crowd]);
  assert.ok(small.per <= small.drawn + 15 * small.checks / 400 + 1, `每格 ${small.per.toFixed(1)} 次、畫面上 ${small.drawn.toFixed(1)} 位`); assert.ok(big.per - big.drawn < 290 * big.checks / 400 * 0.5, `290 位：每格 ${big.per.toFixed(1)} 次，遠的少查`);
  const w = world({ hour: 16 }); await settle(); w.base(); w.run(4); let popped = 0, missing = 0; const was = new Map();
  for (const [x, y] of [[186, 158], [150, 176], [158, 206], [198, 236], [240, 208], [214, 160], [200, 170]]) while (w.me[0] !== x || w.me[1] !== y) {
    w.me[0] += Math.sign(x - w.me[0]); w.me[1] += Math.sign(y - w.me[1]); w.sight(); for (let k = 0; k < 3; k++) w.frame(50); // 主角跑步：一格 150 毫秒
    for (const p of w.life.diagnostics().people) { const near = !p.inside && p.own && Math.max(Math.abs(p.x - w.me[0]), Math.abs(p.y - w.me[1])) <= 12; if (near && !p.on) missing++; if (near && p.on && was.get(p.id) === false) popped++; if (!p.inside) was.set(p.id, p.on); else was.delete(p.id); } // 12 格：直式手機看得到的最遠處；從門口出來的不算
  }
  assert.equal(missing, 0, '看得到的地方沒有漏人'); assert.equal(popped, 0, '沒有人在眼前冒出來');
});

void test('名額：給幾位就畫幾位，最遠的先收、淡出；名額回來就在當下的位置；玩家正在跟的那位一直在；兩支手機名額不同，畫出來的位置仍相同', async () => {
  let room = Infinity; const w = world({ hour: 10, seats: () => room }), other = world({ hour: 10, seats: () => 3 }); await settle(); for (const v of [w, other]) { v.base(); v.run(5); }
  const full = w.walkers(); assert.ok(full >= 6 && full <= LIFE.most); assert.equal(other.walkers(), 3); const D = w.life.diagnostics().people, O = other.life.diagnostics().people;
  for (const [i, p] of O.entries()) if (p.on) { assert.ok(D[i].on, '少的那支畫的，多的那支也有'); assert.ok(Math.hypot(p.x - D[i].x, p.y - D[i].y) < 1e-6); }
  room = 0; w.run(0.3); assert.ok(w.walkers() > 0, '淡出，不是一下子不見'); w.run(1.5); assert.equal(w.walkers(), 0); w.one(); room = Infinity; w.run(4); w.one(true); assert.ok(w.walkers() >= full - 3);
  const f = world({ hour: 12, seats: () => room }); await settle(); f.base(); f.run(3); let who = null, beside = null; const away = (p, q) => Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y));
  for (let k = 0; k < 12000 && !beside; k++) { // 跟著一位走；等到旁邊剛好另有一位，就站到那一位身上（被跟的反而比較遠）
    const P = f.life.diagnostics().people.filter(p => p.on), g = P.find(p => p.id === who) ?? P.filter(p => p.go).toSorted((a, b) => Math.hypot(a.x - f.me[0], a.y - f.me[1]) - Math.hypot(b.x - f.me[0], b.y - f.me[1]))[0]; if (g) f.me = [Math.round(g.x), Math.round(g.y) - 2]; f.sight(); f.frame(50); who = f.life.diagnostics().followed;
    const w = who && f.life.diagnostics().people.find(p => p.id === who); if (w?.on) beside = f.life.diagnostics().people.find(p => p.on && !p.go && p.id !== who && away(p, w) >= 3 && away(p, w) <= 7) ?? null;
  }
  assert.ok(who && beside, '跟著走 5 秒，認得出玩家在跟誰'); f.me = [Math.round(beside.x), Math.round(beside.y)]; f.sight(); room = 1; f.run(1.2); const left = f.life.diagnostics().people.filter(p => p.on); assert.deepEqual(left.map(p => p.id), [who], '只剩一個名額，留給被跟的那位，不是最近的那位');
});

void test('時鐘被往回校 5 分鐘（重連、伺服器換機）：重排當天，位置和別人一樣，不會停在舊行程的頭', async () => {
  const w = world({ hour: 14 }), ref = world({ hour: 14 - 300000 / HOUR }); await settle(); for (const v of [w, ref]) { v.base(); v.run(20); } w.server -= 300000; w.run(1, false); ref.run(1, false); w.one();
  const A = w.life.diagnostics().people, B = ref.life.diagnostics().people; for (const [i, p] of A.entries()) { assert.equal(p.inside, B[i].inside, `${p.id} 在屋裡或外面`); if (p.on && B[i].on) assert.ok(Math.hypot(p.x - B[i].x, p.y - B[i].y) < 0.3, `${p.id} 差 ${Math.hypot(p.x - B[i].x, p.y - B[i].y).toFixed(1)} 格`); }
});

void test('兩支手機一起看：進場時間不同、裝置時鐘快 3 分鐘、一支中途切背景、伺服器時刻晚到 0.1 秒——位置差 0.5 格內，表情與進出門同一刻', async () => {
  const a = world({ hour: 17 }), b = world({ hour: 17 }); b.ms += 180000; await settle(); a.base(); a.run(20); b.server = a.server - 100; b.base(); const say = [[], []], door = []; let worst = 0; // b 晚 20 秒才進來；它的裝置時鐘快 3 分鐘；伺服器時刻慢 0.1 秒（推送在路上的時間；app.js 每次心跳會校準，見下一條）
  const P0 = a.life.diagnostics().people; a.me = b.me = [200, 180]; // 站在大屋門口附近
  for (let k = 0; k < 6000; k++) {
    const off = k > 1000 && k < 1400; a.frame(50); if (off) { b.ms += 50; b.server += 50; } else b.frame(50); if (k < 80 || off) { a.log.length = b.log.length = 0; continue; }
    const P = a.life.diagnostics().people, Q = b.life.diagnostics().people;
    for (const [i, p] of P.entries()) { if (p.on && Q[i].on) worst = Math.max(worst, Math.hypot(p.x - Q[i].x, p.y - Q[i].y)); for (const [n, v] of [[0, p], [1, Q[i]]]) { const s = door[n] ??= [], was = s[i] ??= { on: v.on, at: [] }; if (was.on !== v.on && Math.max(Math.abs(v.x - 200), Math.abs(v.y - 180)) < LIFE.near - 2) was.at.push(k); was.on = v.on; } } // 在眼前出現、不見＝進出門
    for (const [n, v] of [[0, a], [1, b]]) for (const e of v.log.splice(0)) if (e.e === 'emo') { const at = v.ents.get(e.id).position; say[n].push([k, e.id, e.emo, Math.max(Math.abs(at[0] - v.me[0]), Math.abs(at[1] - v.me[1])) <= 12]); }
  }
  assert.ok(worst <= 0.5, `最多差 ${worst.toFixed(2)} 格`); const heard = say[1].filter(([k, , , seen]) => k > 1500 && seen); // 直式手機看得到的 12 格內
   assert.ok(heard.length > 8, `${heard.length} 句`);
  for (const [k, id, emo] of heard) assert.ok(say[0].some(s => s[1] === id && s[2] === emo && Math.abs(s[0] - k) <= 6), '同一句話 0.3 秒內'); let gates = 0; for (const [i, v] of door[1].entries()) for (const k of v.at) if (k > 1500) { gates++; assert.ok(door[0][i].at.some(q => Math.abs(q - k) <= 6), `${P0[i].id} 進出門 0.3 秒內`); } assert.ok(gates > 0, '這段時間有人進出門');
});

void test('伺服器時刻：心跳（每 10 秒）只會把它往前校，慢到的那一筆不會讓時鐘倒退；手機睡著醒來也補得回來', () => {
  const app = playerPageSource(), from = app.indexOf('      const was = globalThis.roServerTime'), step = app.slice(from, app.indexOf('      globalThis.roOdinSight', from)), root = { performance: { now: () => root.p }, p: 0 }; root.globalThis = root; vm.createContext(root);
  const beat = (p, timestamp) => { root.p = p; root.data = { timestamp }; vm.runInContext(`{${step}}`, root); return root.roServerTime && serverNow(root.roServerTime, p); };
  assert.equal(beat(0, 5000), undefined, '還沒收到完整狀態就不動'); root.roServerTime = { serverMs: 10000 - 900, localMs: 1000 }; // 第一筆因為頁面在忙，晚了 0.9 秒才處理
  assert.equal(beat(2000, 10950), 10950, '晚 0.05 秒的心跳比較準：換它'); assert.equal(beat(12000, 20600), 20950, '晚 0.4 秒的心跳：不理'); assert.equal(beat(13000, 90000), 90000, '手機睡著，自己的時鐘停過：跳到現在'); assert.equal(beat(14000, undefined), 91000);
});

void test('一直跟著同一位：等他停下來才有反應，轉過來看你、冒一個表情；再跟下去換一個；只在自己的手機上，行程不變', async () => {
  let found = 0; for (const hour of [9.5, 13, 16]) {
    const w = world({ hour }); await settle(); w.base(); w.run(3); let who = null; const seen = [];
    for (let k = 0; k < 9000 && seen.length < 2; k++) {
      const P = w.life.diagnostics().people.filter(p => p.on), g = P.find(p => p.id === who) ?? P.filter(p => p.go).toSorted((a, b) => Math.hypot(a.x - w.me[0], a.y - w.me[1]) - Math.hypot(b.x - w.me[0], b.y - w.me[1]))[0];
      if (!g) { w.frame(50); continue; } if (who !== g.id) { who = g.id; seen.length = 0; }
      if (Math.hypot(g.x - w.me[0], g.y - w.me[1]) > 2.5) w.me = [Math.round(g.x + Math.sign(w.me[0] - g.x) * 2), Math.round(g.y + Math.sign(w.me[1] - g.y))]; w.sight(); w.log.length = 0; w.frame(50);
      const p = w.life.diagnostics().people.find(v => v.id === who), c = data.cast.find(v => v.id === who); for (const e of w.log) if (e.e === 'emo' && e.id === p.gid && w.life.diagnostics().noticed > seen.length) { assert.equal(p.go, false, '停下來才回頭'); assert.equal(e.emo, seen.length ? ({ quick: 7, cat: 3 })[c.kind] ?? 4 : 1); w.run(0.5, false); const v = w.ents.get(p.gid), to = Math.atan2(w.me[1] - v.position[1], w.me[0] - v.position[0]), S = [[0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1]][v.direction]; assert.ok(Math.cos(to - Math.atan2(S[1], S[0])) > 0.7, '臉朝玩家'); seen.push(e.emo); }
    }
    found += seen.length;
  }
  assert.ok(found >= 3, `${found} 次`);
});
