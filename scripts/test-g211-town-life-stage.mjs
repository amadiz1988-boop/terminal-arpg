// G8L-211 會生活的城鎮：和 Legacy 交接的那一層（odin-town-life.mjs）。假的人物清單與鏡頭、真的進場閘門（odin-tw-chatter.mjs createTwGate）、真的資料與劇本、自己的時鐘。
// ★必過：伺服器站在原位的那一位和劇本裡的那一位不會同時在畫面上；沒有人在鏡頭內憑空出現或消失；兩支手機看到同一位在同一處。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { GAME_DAY, GAME_EPOCH, serverNow } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { HUB_NPCS } from '../ops/ro-stack/dashboard/odin-hub-npcs.mjs';
import { createTown } from '../ops/ro-stack/dashboard/odin-town-plan.mjs';
import { LIFE, createTownLife, inView, lifeChoice } from '../ops/ro-stack/dashboard/odin-town-life.mjs';
import LINES from '../ops/ro-stack/dashboard/odin-greet-lines.mjs';
import { createGreeter } from '../ops/ro-stack/dashboard/odin-town-greet.mjs';
import { readBlock, readPack } from '../ops/ro-stack/dashboard/odin-map-cells.mjs';
import { createTwGate } from '../ops/ro-stack/dashboard/odin-tw-chatter.mjs';
import { isHim, npcsOf, outOf, townOf } from './gen-town-life.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const data = JSON.parse(readFileSync(join(import.meta.dirname, '../public/ro/data/town-life/g8l_hub.json'), 'utf8')), HOUR = GAME_DAY / 24, SIGHT = 14, SERVER0 = 110000000, movers = new Set(data.cast.map(c => c.id));
const at = (hour, day = 4000) => GAME_EPOCH + day * GAME_DAY + hour * HOUR, settle = () => new Promise(r => setImmediate(r)), file = () => structuredClone(data), dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// 直式手機的鏡頭：左右各 3.8 格、上 11 下 9（平的，夠用）。欄排列同 gl-matrix
const lens = (me, side = 3.8) => ({ direction: 0, modelView: [1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, -me[0] - 0.5, -me[1] - 1.5, 0, 1], projection: [1 / side, 0, 0, 0, 0, 0.1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] });

// 一座假的舞台：ents＝Legacy 的人物（編號 → 人）、伺服器照主角位置送 in／out、life 接法同 odin-rbl-stage.mjs
function world({ hour = 10, load = () => file(), clock = true, seats = () => Infinity, decodeMs = 40, broken = null, hero = HUB_NPCS.arrival, side = 3.8, dud = () => false, unseen = null, walkable = () => true, home = 'g8l_hub', list = HUB_NPCS.npcs, mine = n => movers.has(n.cls) } = {}) {
  const w = { ms: 1000, server: at(hour), clock, ents: new Map(), me: [...hero], seen: new Set(), log: [], loads: 0, decodes: [], ready: new Set(), kept: new Set(), warned: [], frames: 0, people: [], tired: false, popped: 0, gone: 0 };
  const npcs = list.map(([cls, x, y], i) => ({ id: SERVER0 + i, cls, x, y }));
  const make = e => { w.ents.set(e.id, { GID: e.id, job: e.cls, position: [e.x, e.y, 0], direction: 0, action: 0, animation: { tick: 0 }, walk: { dist: 0 }, render() { w.drawn = (w.drawn ?? 0) + 1; }, effectColor: [1, 1, 1, 1], files: { body: { pal: null } }, setAction(o) { this.action = o.action; } }); };
  const packets = e => { w.log.push(e); if (e.e === 'in') { if (!w.ents.has(e.id)) make(e); } else if (e.e === 'out') w.ents.delete(e.id); return true; };
  let gate = createTwGate({ hero: () => ({ position: w.me }), loaded: () => true }), inMap = false;
  w.life = createTownLife({ things: () => w.things ?? [], map: home, clock: () => (w.clock ? w.server : null), hero: () => ({ position: w.me }), view: () => lens(w.me, w.side ?? side), get: id => { if (broken && w.frames > 60) { broken = null; throw new Error('壞掉'); } return w.ents.get(id) ?? null; }, drop: id => w.ents.delete(id), emit: packets,
    evict: id => { gate.pass({ e: 'out', id }); w.ents.delete(id); }, restore: packets, others: () => w.people, height: () => 0, walkable, path: cls => `look${cls}`, picture: (cls, who) => `圖${cls}/${who}`, dye: (cls, who) => `色${cls}/${who}`, undye: () => { w.undyed = (w.undyed ?? 0) + 1; }, loaded: cls => w.ready.has(cls), keep: (cls, on) => (on ? w.kept.add(cls) : w.kept.delete(cls)), free: cls => w.ready.delete(cls),
    decode: (cls, done) => w.decodes.push({ cls, due: w.ms + decodeMs, done }), seats, unseen, tired: () => w.tired, load: async map => { w.loads++; return load(map); }, now: () => w.ms, warn: (...a) => w.warned.push(a) });
  const send = e => { if (!w.life.take(e)) for (const one of gate.pass(e)) packets(one); };
  w.sight = () => { for (const n of npcs) { const near = Math.max(Math.abs(n.x - w.me[0]), Math.abs(n.y - w.me[1])) <= SIGHT; if (near === w.seen.has(n.id)) continue; if (near) w.seen.add(n.id); else w.seen.delete(n.id); send(near ? { e: 'in', kd: 'npc', ...n } : { e: 'out', id: n.id }); } };
  w.base = (map = home) => { w.ents.clear(); gate = createTwGate({ hero: () => ({ position: w.me }), loaded: () => true }); w.seen = new Set(); inMap = map === home; w.life.enter(map); if (inMap) w.sight(); w.was = null; }; // 進圖、同圖傳送、視野整批重送
  w.leave = () => { w.life.clear(); w.ents.clear(); inMap = false; w.was = null; };
  w.frame = (step = 50, real = step) => { w.ms += step; w.server += real; w.frames++; for (const d of w.decodes.splice(0)) if (d.due <= w.ms) { if (!dud(d.cls)) w.ready.add(d.cls); d.done(); } else w.decodes.push(d); if (inMap) { w.life.frame(); for (const e of gate.admit(w.ms)) packets(e); } };
  w.inside = (x, y) => inView(lens(w.me, side), x, y, 0, -0.8) && y - w.me[1] > -9.5; // 整個人都在畫面裡
  // 每一格：伺服器的那一位和劇本的不同時在；載入畫面拿開之後，畫面裡沒有人憑空出現、消失（進出門會淡入淡出，透明度 0.7 以下不算）
  w.check = () => {
    const d = w.life.diagnostics(), open = !w.life.waiting(), now = new Map(d.people.filter(p => (w.ents.get(p.gid)?.effectColor[3] ?? 0) > 0.7).map(p => [p.gid, p]));
    assert.ok(w.decodes.length <= 1 && d.looks <= LIFE.looks, `同時解 ${w.decodes.length} 位的圖、留著 ${d.looks} 位`);
    for (const p of d.people) assert.ok(!npcs.some(n => n.cls === p.id && mine(n) && w.ents.has(n.id)), `${p.id} 伺服器的那一位和劇本的同時在`);
    if (w.was && w.open) { for (const [gid, p] of now) if (!w.was.has(gid) && w.inside(p.x, p.y) && !w.near?.has(gid)) w.popped++; for (const [gid, p] of w.was) if (!d.people.some(q => q.gid === gid) && w.inside(p.x, p.y)) w.gone++; }
    w.near = new Set(d.people.map(p => p.gid)); w.was = now; w.open = open; return d;
  };
  w.run = (secs, each = null, step = 50) => { for (let k = 0; k < secs * 1000 / step; k++) { w.frame(step); const d = w.check(); each?.(d, k); } };
  w.walk = (x, y, each = null) => { while (w.me[0] !== x || w.me[1] !== y) { const dx = Math.sign(x - w.me[0]), dy = Math.sign(y - w.me[1]); for (let k = 0; k < 3; k++) { w.me = [w.me[0] + dx / 3, w.me[1] + dy / 3]; if (k === 2) { w.me = w.me.map(Math.round); w.sight(); } w.frame(50); each?.(w.check()); } } }; // 主角跑步：一格 150 毫秒
  w.shown = () => w.life.diagnostics().people; w.standing = () => npcs.filter(n => mine(n) && w.ents.has(n.id)).length;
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

void test('★剛傳送進來：人照自己的行程經過（使用者 12/26：人少的片刻是正常的），早中晚夜最多隔一分鐘就有人走過，沒有人憑空出現或消失', async () => {
  let met = 0, talk = 0;
  for (const hour of [7, 12, 19, 1]) {
    const w = world({ hour }); await settle(); w.base(); assert.equal(w.life.waiting(), true, '載入畫面等人到齊'); for (let k = 0; k < 100 && w.life.waiting(); k++) w.frame();
    assert.equal(w.life.waiting(), false); met += w.life.diagnostics().shown >= 1; assert.equal(w.standing(), 0, '伺服器站著的那幾位收著不畫');
    let gap = 0, worst = 0, busy = 0, n = 0; w.run(120, d => { const go = d.people.filter(p => p.go && w.inside(p.x, p.y)).length; n++; if (go) { busy++; gap = 0; } else worst = Math.max(worst, gap += 50); });
    assert.ok(worst <= 60000 && busy / n >= 0.1, `${hour} 點：${(busy / n * 100).toFixed(0)}%、空窗 ${worst / 1000} 秒`); assert.deepEqual([w.popped, w.gone], [0, 0], `${hour} 點憑空出現、消失`); // 這裡只算整個人都在畫面裡的，比劇本測試嚴
    const p = world({ hour, hero: [200, 182] }); await settle(); p.base(); p.run(120); talk += p.log.filter(e => e.e === 'emo').length; assert.ok(w.log.every(e => ['in', 'out', 'emo'].includes(e.e)), '只有給畫面的事件'); assert.equal(w.loads, 1);
  }
  assert.ok(met >= 2 && talk >= 8, `四次裡 ${met} 次一進來就有人；廣場上四次各兩分鐘共 ${talk} 句`); // 剛進來那一塊只准經過、不准停留（quiet），說話在廣場聽
});

void test('邊跑邊看：跑過整座城，前面的人早就備好，不漏人、不憑空出現；走路圖最多留 24 位', async () => {
  const w = world({ hour: 16 }); await settle(); w.base(); w.run(5); const met = new Set(); let busy = 0, n = 0, most = 0;
  for (const [x, y] of [[186, 158], [150, 176], [158, 206], [198, 236], [240, 208], [214, 160], [200, 170]]) w.walk(x, y, d => { n++; const go = d.people.filter(p => p.go && w.inside(p.x, p.y)); if (go.length) busy++; for (const p of go) met.add(p.id); most = Math.max(most, w.ready.size); });
  assert.ok(busy / n > 0.05 && met.size >= 4, `${(busy / n * 100).toFixed(0)}% 的時間有人在走、遇到 ${met.size} 位`); // 主場以外只要遇得到人 assert.ok(w.popped + w.gone <= 1, `憑空 ${w.popped}＋${w.gone}`); assert.ok(most <= LIFE.looks, `${most} 位的圖`); assert.ok(w.kept.size <= LIFE.looks); assert.equal(w.life.diagnostics().bad, 0);
});

void test('資料晚到：先照舊站著；到了之後，等他離開鏡頭才換手，鏡頭裡看不出來', async () => {
  let give = null; const w = world({ load: () => new Promise(r => { give = () => r(file()); }) }); await settle(); w.base(); w.run(3); assert.equal(w.life.diagnostics().shown, 0); const stood = w.standing(); assert.ok(stood >= 10, `照舊站著 ${stood} 位`);
  give(); await settle(); await settle(); w.run(20); assert.ok(w.life.diagnostics().shown >= 3); assert.ok(w.standing() < stood); assert.deepEqual([w.popped, w.gone], [0, 0]);
});

void test('視野整批重送、關眼再開、離開再回來：每次都接回同一刻；離開就全部收掉', async () => {
  const w = world({ hour: 11 }), still = world({ hour: 11 }); await settle(); for (const v of [w, still]) { v.base(); v.run(5); } let all = 0; // 兩邊都看得到的人次：某一刻附近只有一兩位很正常，六次加起來要夠
  const same = () => { still.run((w.server - still.server) / 1000); still.run(1); w.run(1); const A = new Map(still.shown().map(p => [p.i, p])); let both = 0; for (const p of w.shown()) if (A.has(p.i)) { both++; assert.ok(dist(p, A.get(p.i)) < 0.5, `${p.id} 差 ${dist(p, A.get(p.i)).toFixed(2)} 格`); } assert.ok(both >= 1); all += both; };
  for (let k = 0; k < 4; k++) { w.base(); w.run(3); same(); }
  w.leave(); assert.equal(w.ents.size, 0); w.ms += 60000; w.server += 60000; w.base(); w.run(3); same();
  w.leave(); w.base('prt_fild08'); w.run(3); assert.equal(w.life.diagnostics().shown, 0); assert.equal(w.kept.size, 0, '換圖就放掉走路圖'); w.base(); w.run(3); same(); assert.equal(w.loads, 1, '資料檔一頁只抓一次'); assert.ok(all >= 15, String(all));
});

void test('★兩支手機、不同時間進場、站在同一點：兩分鐘內每一位位置差都在 1 格內，同一句話同一刻說', async () => {
  const a = world({ hour: 17 }), b = world({ hour: 17, side: 17.8 }); b.ms += 180000; await settle(); a.base(); a.run(20); b.server = a.server - 100; b.base(); b.run(4); a.run(4); let worst = 0, seen = 0; const say = [[], []]; a.log.length = b.log.length = 0; // b 晚 20 秒進場、橫放、裝置時鐘快 3 分鐘、伺服器時刻慢 0.1 秒
  for (let k = 0; k < 2400; k++) {
    a.frame(50); b.frame(50); const Q = new Map(b.shown().map(p => [p.i, p])); for (const p of a.shown()) if (Q.has(p.i)) { seen++; worst = Math.max(worst, dist(p, Q.get(p.i))); }
    for (const [n, v] of [[0, a], [1, b]]) for (const e of v.log.splice(0)) if (e.e === 'emo') say[n].push([k, e.id, e.emo]);
  }
  assert.ok(seen > 2400 && worst <= 1, `${seen} 次比對，最多差 ${worst.toFixed(2)} 格`); let both = 0; for (const [k, id, emo] of say[0]) if (say[1].some(s => s[1] === id && s[2] === emo && Math.abs(s[0] - k) <= 8)) both++; assert.ok(say[0].length < 4 || both >= say[0].length * 0.4, `${both}/${say[0].length} 句一樣`); // 同時最多 3 個表情是各自的手機在限，橫放看得多、有些句子輪不到
});

void test('★有人出城、進城：在旁邊看著的兩支手機（一支早就開著、一支剛打開）看到的人完全相同，沒有人憑空消失', { timeout: 120000, skip: !data.travel && '目前沒有人跨城（使用者 12/25）' }, async () => {
  const town = createTown(data), o = {}, turns = []; for (const r of data.travel.who) { const lap = town.agents.find(v => v.p === r.p); let was = town.now(lap, at(10)); for (let t = at(10); t < at(34) && turns.length < 8; t += 1000) { const a = town.now(lap, t), go = was ?? a; if (!a !== !was) { town.where(go, town.time(t), o); turns.push([t, lap.p, data.seats[o.seat].slice(0, 2)]); assert.equal(o.on, false, '離開、回來的那一刻，人在城門外'); } was = a; } }
  assert.ok(turns.length >= 4); let both = 0;
  for (const [t, p, hero] of turns) {
    const a = world({ hero }), b = world({ hero }); await settle(); a.server = t - 330000; a.base(); a.run(45); b.server = a.server; b.base(); b.run(3); a.run(3); const miss = a.shown().map(q => q.id).filter(id => !b.shown().some(q => q.id === id)); assert.ok(miss.length <= 2 && !miss.includes(data.cast[p].id), `剛打開就少了 ${miss}`); // 打開時人剛好踏進畫面、圖還沒解好：等他走出去才放，不憑空冒出（odin-town-life.mjs bare）
    for (let k = 0; k < 8000; k++) { a.frame(50); b.frame(50); if (k % 5) continue; a.check(); const see = v => v.shown().filter(q => v.inside(q.x, q.y) && !miss.includes(q.id)).map(q => [q.id, Math.round(q.x * 50), Math.round(q.y * 50), q.go]).toSorted((x, y) => x[0] - y[0]); assert.deepEqual(see(a), see(b), `換時段前後 ${(a.server - t) / 1000} 秒`); if (a.shown().some(q => q.id === data.cast[p].id)) both++; }
    assert.equal(a.gone, 0);
  }
  assert.ok(both > turns.length * 15, `看到 ${both} 次`);
});

void test('★搬去別座城的人：伺服器還站在原位，手機把他收起來；劇本壞掉就照舊站著。演在別處（野外）的人：城裡先不畫，放回來才又出現', async () => {
  const [id, x, y] = data.gone[0], w = world({ hero: [x + 1, y - 2] }), there = v => [...v.ents.values()].filter(e => e.job === id).length; await settle(); w.base(); w.run(5); assert.equal(there(w), 0); assert.ok(w.seen.size > 0);
  const b = world({ hero: [x + 1, y - 2], load: () => Promise.reject(new Error('404')) }); await settle(); b.base(); b.run(5); assert.equal(there(b), 1);
  const c = world(); await settle(); c.base(); c.run(20); const who = c.shown()[0].id, sees = () => c.shown().some(p => p.id === who); c.life.elsewhere(who, true); c.run(1); assert.equal(sees(), false); let back = 0; c.run(400, () => { if (sees()) back++; }, 200); assert.equal(back, 0); c.life.elsewhere(who, false); c.run(2400, () => { if (sees()) back++; }, 200); assert.ok(back > 0);
});

void test('★城裡自己的路人：同款站了好幾個，會走的收起來、不會走的照舊站著；會走的不會變成兩個', async () => {
  const map = 'geffen', own = JSON.parse(readFileSync(outOf(map), 'utf8')), list = npcsOf(map), locals = own.cast.filter(c => c.local), mine = n => locals.some(c => isHim(c, [n.cls, n.x, n.y])), twin = list.find(([cls, x, y]) => locals.some(c => c.id === cls) && !locals.some(c => isHim(c, [cls, x, y])));
  assert.ok(twin && new Set(locals.map(c => c.id)).size < locals.length, '這座城要有同款的人才測得到');
  for (const [x, y] of [townOf(map).arrival, ...locals.map(c => c.at), twin.slice(1)]) {
    const w = world({ home: map, list, mine, hero: [x, y - 2], load: () => structuredClone(own) }); await settle(); w.base(); w.run(30); assert.equal(w.standing(), 0, `${x},${y} 會走的還站在原位`);
    for (const p of w.shown()) { const e = w.ents.get(p.gid), pal = e.files.body.pal; assert.ok(pal.startsWith(`色${e.job}/`), '每一位進畫面都問過自己的顏色'); if (own.cast.find(c => c.walk === e.job)?.local) assert.match(pal, new RegExp(`/${map}:\\d+:\\d+,\\d+$`)); }
    if (x === twin[1] && y === twin[2]) assert.ok([...w.ents.values()].some(e => e.GID < 110001000 && e.job === twin[0] && e.position[0] === x && e.position[1] === y), '不會走的同款不能跟著不見');
    const here = w.shown().map(p => p.i); assert.equal(new Set(here).size, here.length);
    const undyed = w.undyed ?? 0; w.leave(); assert.equal(w.undyed ?? 0, undyed + 1, '離開這座城：顏色全放掉');
  }
});

void test('★主動打招呼接在劇本上：真的世界樹、真的走法，來十趟：不瞬移、不穿人、不碰玩家，走回去時和劇本接得上，另一支手機的那一位照走', { timeout: 120000 }, async () => {
  let done = 0, left = 0, met = 0; /* left：下一站太遠，走出畫面再接回行程 */ for (const [n, hour] of [3, 11, 17, 21].entries()) {
    const w = world({ hero: [[200, 182], [200, 170], [192, 190], [210, 178]][n % 4], hour, side: 5 }), said = []; let g = null, seed = n * 7919 + 11, was = null, hop = 0; await settle(); w.base();
    w.life.greet(host => (assert.equal(host.look({ p: { c: { walk: 19446 }, who: 'geffen:101:1,2' } }), '圖19446/geffen:101:1,2'), g = createGreeter({ ...host, say: (q, text) => said.push(text), lines: LINES, allowed: () => host.ready(), bar: { open() {}, close() {} }, roll: () => (seed = seed * 16807 % 2147483647) / 2147483647 }))); let name = null;
    for (let k = 0; k < 12000; k++) {
      w.frame(50); const d = w.check(), v = g.diagnostics(); if (v.name === 'wait' && name !== 'wait') { met++; if (met % 3) g.answer(met % 5); } if (name === 'home' && v.name === null) done++; if (name === 'exit' && v.name === null) left++; name = v.name;
      const q = d.people.find(p => p.id === (v.who ?? was?.id)), e = q && w.ents.get(q.gid); if (!q || !e) { was = null; continue; } const now = { id: q.id, x: e.position[0], y: e.position[1] };
      if (was?.id === now.id) assert.ok(dist(was, now) < 0.45 /* 貓是跳著走，跳到一半最快 0.44 */, `${now.id} 跳了 ${dist(was, now).toFixed(2)} 格（${name}）`); was = now; hop = Math.max(hop, e.position[2]);
      if (v.who) { assert.ok(Math.max(Math.abs(now.x - w.me[0]), Math.abs(now.y - w.me[1])) >= 0.9, '踩到玩家'); for (const p of d.people) if (p.gid !== q.gid) assert.ok(Math.max(Math.abs(p.x - now.x), Math.abs(p.y - now.y)) >= 0.4, `${now.id} 穿過 ${p.id}（${name}）`); }
    }
    assert.equal(w.gone, 0); assert.deepEqual(w.warned, []); assert.ok(said.length >= 2, `${hour} 點沒人來`);
  }
  assert.ok(met >= 10 && done >= 6 && done + left === met, `來了 ${met} 趟、走回去 ${done} 趟、走出畫面 ${left} 趟`);
});

// R126 上線後世界樹（常駐 56 位）沒有人來打招呼：真人 8 位以上、手機吃力時整個停掉。人多只該少放背景走動的人
const LAND = (() => { const p = readPack(new Uint8Array(readFileSync(join(import.meta.dirname, '../public/ro/data/odin-map-cells/g8l_hub.bin')))), B = new Map(); return (x, y) => { if (x < 0 || y < 0 || x >= p.width || y >= p.height) return false; const k = (x >> 6) * 99 + (y >> 6); let b = B.get(k); if (!b) B.set(k, b = readBlock(p, x >> 6, y >> 6)); return (b.types[(y & 63) * b.width + (x & 63)] & 2) !== 0; }; })();
void test('★進城兩分鐘內一定有人來：世界樹擠 56 位、站在地圖邊、手機吃力、空城，各 12 次至少 95%；不憑空出現消失、不瞬移、不穿過站著的人，演完回得去', { timeout: 120000 }, async () => {
  for (const [name, spot, crowd, tired] of [['56 位', [200, 170], 56], ['地圖邊 56 位', [258, 206], 56], ['地圖邊沒人', [258, 206], 0], ['手機吃力', [200, 170], 56, true], ['空城', [200, 170], 0]]) {
    let came = 0; for (let n = 0; n < 12; n++) {
      let seed = n * 7919 + 13, was = null; const roll = () => (seed = seed * 16807 % 2147483647) / 2147483647, w = world({ hero: spot, hour: n * 2, walkable: LAND, side: n % 3 ? 3.8 : 7 }); roll(); roll(); let g = null; await settle(); w.tired = Boolean(tired);
      while (w.people.length < Math.min(crowd, 40)) { const p = [spot[0] + Math.floor(roll() * 29) - 14, spot[1] + Math.floor(roll() * 29) - 14]; if (LAND(...p) && dist({ x: p[0], y: p[1] }, { x: spot[0], y: spot[1] }) >= 1) w.people.push(p); } // 畫面上的真人最多 40 位（odin-crowd-gate.mjs）
      w.base(); w.life.greet(host => (g = createGreeter({ ...host, lines: LINES, allowed: () => host.ready(), bar: { open() {}, close() {} }, roll }))); let first = false;
      for (let k = 0; k < 4800; k++) {
        w.frame(50); const d = w.life.diagnostics(), v = g.diagnostics(); if (n % 3) w.life.waiting(); /* 同圖傳送、重連、揭幕逾時：沒有人來問 waiting，也要來 */ if (!first && v.name === 'wait' && k <= 2400) { first = true; came++; if (n % 2) g.answer(n % 5); }
        const q = v.who && d.people.find(p => p.id === v.who), e = q && w.ents.get(q.gid); if (!e) { w.seenBy = new Set(d.people.map(p => p.gid)); if (was) { assert.ok(!w.inside(was.x, was.y) || w.ents.has(was.gid), `${name} ${n}：在畫面裡消失`); if (first && !v.who) break; } was = null; continue; }
        const now = { x: e.position[0], y: e.position[1], gid: q.gid }; if (was) assert.ok(dist(was, now) < 0.42, `${name} ${n}：瞬移（${v.name}）`); else assert.ok(w.seenBy?.has(q.gid) || !w.inside(now.x, now.y), `${name} ${n}：憑空出現`); was = now;
        assert.ok(Math.max(Math.abs(now.x - spot[0]), Math.abs(now.y - spot[1])) >= 0.9, '踩到玩家'); assert.ok(!w.people.some(p => Math.max(Math.abs(p[0] - now.x), Math.abs(p[1] - now.y)) < 0.4), `${name} ${n}：穿過真人（${v.name}）`);
        w.seenBy = new Set(d.people.map(p => p.gid));
      }
      assert.equal(g.diagnostics().name, null, `${name} ${n}：演完沒有回去`); assert.deepEqual(w.warned, []);
    }
    assert.ok(came / 12 >= 0.95, `${name}：12 次只來 ${came} 次`);
  }
});

void test('真人多就讓位：8 位以上少放、20 位以上不放；只在鏡頭外減，門檻附近不會忽有忽無；手機吃力也少放', async () => {
  const count = async set => { const w = world({ hour: 12 }); await settle(); w.base(); w.run(3); set(w); w.run(60); let sum = 0; w.run(60, d => { sum += d.people.length; }); assert.equal(w.gone, 0, '鏡頭內沒有人消失'); return sum / 1200; };
  const crowd = n => w => { w.people = Array.from({ length: n }, (_, i) => [200 + i % 5 * 9 - 18, 185 + Math.floor(i / 5) * 5]); };
  const full = await count(() => {}), some = await count(crowd(8)), none = await count(crowd(20)), hot = await count(w => { w.tired = true; }); assert.ok(some < full * 0.65 && some > 0.5, `${full.toFixed(1)} → ${some.toFixed(1)}`); assert.ok(none < 0.6, `20 位真人：${none.toFixed(1)}`); assert.ok(hot < full * 0.7);
  const w = world({ hour: 12 }); await settle(); w.base(); w.run(3); crowd(8)(w); w.run(1); const k = w.life.diagnostics().share; for (const n of [7, 8, 7, 9, 7]) { crowd(n)(w); w.run(1); assert.equal(w.life.diagnostics().share, k); } crowd(5)(w); w.run(1); assert.equal(w.life.diagnostics().share, 1);
});

void test('頭上有劇情記號的人：真人多、手機吃力也照樣在場，不會被減掉；其他人照減；名額是 0 就不硬放', async () => {
  const crowd = w => { w.people = Array.from({ length: 24 }, (_, i) => [200 + i % 5 * 9 - 18, 185 + Math.floor(i / 5) * 5]); };
  const seen = async (set, on = [], seats = undefined) => { const w = world({ hour: 12, ...(seats && { seats }) }), n = new Map(); await settle(); set(w); w.base(); w.life.greet(() => ({ frame() {}, enter() {}, leave() {}, drop() {}, coming: () => false, pose: (g, o) => o, marked: id => on.includes(id) })); w.run(3); w.run(60, d => { for (const v of d.people) n.set(v.id, (n.get(v.id) ?? 0) + 1); }); assert.equal(w.gone, 0, '鏡頭內沒有人消失'); return n; };
  const all = await seen(() => {}), few = await seen(crowd), hot = await seen(w => { w.tired = true; }), lost = [...all].filter(([id, n]) => n > 600 && !few.has(id) && !hot.has(id)).map(([id]) => id); assert.ok(lost.length > 0, '有人平常在、吃力時被減掉');
  const id = lost[0]; for (const set of [crowd, w => { w.tired = true; }]) { const n = await seen(set, [id]); assert.ok(n.get(id) > 600, `${id}：${n.get(id) ?? 0}`); }
  assert.deepEqual([...(await seen(crowd, [id])).keys()], [id], '沒有記號的照樣讓位'); assert.equal((await seen(crowd, [id], () => 0)).size, 0);
});

void test('名額：給幾位就畫幾位；變少先收鏡頭外的，給 0 才淡出', async () => {
  let room = Infinity; const w = world({ hour: 10, seats: () => room, side: 17.8 }); await settle(); w.base(); w.run(6); const full = w.life.diagnostics().shown; assert.ok(full >= 4 && full <= LIFE.most, String(full));
  room = 2; w.run(3); assert.equal(w.gone, 0, '鏡頭內的等他走出去'); room = 0; w.run(3); assert.equal(w.life.diagnostics().shown, 0); room = Infinity; w.run(60); assert.ok(w.life.diagnostics().shown >= full / 2, `${w.life.diagnostics().shown}/${full}`);
});

void test('不擋路、不穿過玩家：走到主角面前會側身讓開，最多偏不到一格', async () => {
  const w = world({ hour: 12, hero: [200, 176] }); await settle(); w.base(); let close = 9, off = 0; w.run(240, d => { for (const p of d.people) { const e = w.ents.get(p.gid); off = Math.max(off, Math.hypot(e.position[0] - p.x, e.position[1] - p.y)); if (p.go) close = Math.min(close, Math.hypot(e.position[0] - w.me[0], e.position[1] - w.me[1])); } });
  assert.ok(off <= LIFE.body + 1e-6, `偏 ${off.toFixed(2)} 格`); assert.ok(close >= 0.6, `最近 ${close.toFixed(2)} 格`);
});

void test('退回：資料抓不到、時鐘沒校正、半路出錯、圖還沒放上去——都變回站在原位的樣子', async () => {
  const none = world({ load: () => { throw new Error('404'); } }); none.base(); await settle(); await settle(); none.run(3); const all = none.standing(); assert.ok(all >= 10); assert.equal(none.life.diagnostics().shown, 0); assert.equal(none.warned.length, 1);
  const bad = world({ load: () => ({ ...file(), nodes: null }) }); await settle(); await settle(); bad.base(); bad.run(3); assert.equal(bad.standing(), all);
  const early = world({ clock: false }); await settle(); early.base(); early.run(3); assert.equal(early.standing(), all, '時鐘還沒校正：照舊站著');
  const crash = world({ broken: 'get' }); await settle(); crash.base(); for (let k = 0; k < 120; k++) crash.frame(); assert.equal(crash.life.diagnostics().broken, true); assert.equal(crash.standing(), all, '半路出錯：全部回到原位'); assert.equal(crash.life.diagnostics().shown, 0);
  const blank = world({ dud: () => true }); await settle(); blank.base(); blank.run(60); assert.equal(blank.life.diagnostics().shown, 0); assert.ok(blank.standing() >= 1 && blank.life.diagnostics().bad >= 1, '走路圖還沒放上去：解不開的照舊站著');
});

void test('★看不到就不畫：城裡擺 30 位，只有幾位在畫面內；畫面外的每格繪製、位置、面向、動作一次都不碰，也不問劇本；進畫面那一格直接站在劇本的位置', async () => {
  // 真的那一層（睡多久、影子算不算、鏡頭動了叫醒）在 test-g211-actor-view.mjs「看不到就不畫」；這裡用同樣的接法：睡著後每 0.3 秒才再看一次
  const make = async on => {
    const doze = new Map(), pos = new Map(); let shown = false; const w = world({ hour: 15, unseen: { stir() {}, rouse: e => doze.delete(e), asleep: e => (doze.get(e) ?? 0) > w.ms, outside(e, x, y) { if (w.inside(x, y) || w.wide(x, y) || shown || !on) return doze.delete(e) && false; doze.set(e, w.ms + 300); return true; } } });
    w.wide = (x, y) => inView(lens(w.me, w.side ?? 3.8), x, y, 0, 0.3); w.touched = new Map(); await settle(); w.base(); w.run(6); w.reveal = () => { shown = true; };
    w.spy = () => { for (const p of w.shown()) { const e = w.ents.get(p.gid); if (pos.has(e)) continue; pos.set(e, 1); const hit = () => w.touched.set(e, (w.touched.get(e) ?? 0) + 1), raw = e.position; e.position = new Proxy(raw, { set: (o, k, v) => { hit(); o[k] = v; return true; } }); let d = e.direction, a = e.action; Object.defineProperty(e, 'direction', { get: () => d, set: v => { hit(); d = v; } }); Object.defineProperty(e, 'action', { get: () => a, set: v => { hit(); a = v; } }); } };
    w.paint = () => { w.drawn = 0; for (const p of w.shown()) { const e = w.ents.get(p.gid); if ((doze.get(e) ?? 0) > w.ms) continue; if (on && !shown && !w.wide(...e.position)) { doze.set(e, w.ms + 300); continue; } w.drawn++; } return w.drawn; }; return w; };
  const a = await make(true), b = await make(false); let out = 0, seen = 0, late = 0; const p0 = [a, b].map(w => w.life.diagnostics().poses);
  for (let k = 0; k < 3600; k++) {
    for (const w of [a, b]) { w.frame(16); w.spy(); w.paint(); w.touched.clear(); } a.check(); a.me[0] += k % 900 < 450 ? 0.01 : -0.01; b.me[0] = a.me[0];
    for (const w of [a, b]) w.frame(16); const B = new Map(b.shown().map(p => [p.gid, b.ents.get(p.gid)]));
    for (const p of a.shown()) { const e = a.ents.get(p.gid), f = B.get(p.gid); if (!f) continue; const near = a.wide(f.position[0], f.position[1]); if (!near && !a.wide(e.position[0], e.position[1])) { out++; if (a.touched.get(e)) late++; } else if (a.inside(f.position[0], f.position[1])) { seen++; assert.ok(Math.hypot(e.position[0] - f.position[0], e.position[1] - f.position[1]) < 0.05, `第 ${k} 格 ${p.id} 進了畫面還在舊位置`); } }
    a.paint(); b.paint();
  }
  const [pa, pb] = [a, b].map((w, i) => w.life.diagnostics().poses - p0[i]); assert.ok(out > 3000 && seen > 1500, `${out}／${seen}`); assert.ok(late <= out * 0.004, `畫面外 ${out} 人次，碰了 ${late} 次（只准剛走出去的那一格）`); assert.ok(pa < pb * 0.85 /* 站著的人本來就四分之一秒才問一次，省的比例看當時幾個人在走：觀察加倍後，調停留前的行程也是 0.81 */, `問劇本 ${pa}／${pb}`); assert.deepEqual([a.popped, a.gone], [0, 0]);
  a.reveal(); a.run(1); b.run(1); a.touched.clear(); a.frame(16); assert.ok(a.touched.size >= a.shown().length * 0.4, '小視窗打開：全部醒');
});

void test('畫面內的人隔格才問劇本：每秒 60 格走三分鐘，位置和每格問的差不到 0.06 格；問的次數少四成', async () => {
  const w = world({ hour: 12 }); await settle(); w.base(); w.run(6); const town = createTown(file()), was = new Map(); let far = 0, back = 0, n = 0, seen = 0; const p0 = w.life.diagnostics().poses;
  for (let k = 0; k < 10800; k++) {
    w.frame(1000 / 60); const d = w.life.diagnostics(), now = new Map(d.people.map(p => [p.gid, p]));
    for (const [gid, p] of now) { const e = w.ents.get(gid), a = town.now(town.agents.find(q => q.p === data.cast.findIndex(c => c.id === p.id)), w.server); if (!a) continue; const o = town.where(a, d.u, {}); if (!o.on || Math.hypot(o.x - w.me[0], o.y - w.me[1]) < 4) { was.delete(gid); continue; } seen++;
      far = Math.max(far, Math.hypot(e.position[0] - o.x, e.position[1] - o.y)); const b = was.get(gid); if (b && o.go && b.o.go && o.d === b.o.d && (e.position[0] - b.x) * (o.x - b.o.x) + (e.position[1] - b.y) * (o.y - b.o.y) < -1e-9) back++; was.set(gid, { x: e.position[0], y: e.position[1], o }); n++; }
  }
  assert.ok(n > 5000, `看了 ${n} 次`); assert.ok(far < 0.06, `最多差 ${far.toFixed(3)} 格`); assert.ok(back <= n / 500, `急停、轉彎那一格多走的收回來（手機上不到 2 點）：${back} 次`); const asked = w.life.diagnostics().poses - p0; assert.ok(asked < seen * 1.6, `問 ${asked} 次、人次 ${seen}`);
});

void test('主角一直在走：四分之一秒才重看一次誰該在場，不是每格都看；畫面內的人每格照劇本站，沒有人憑空出現或消失', async () => {
  const w = world({ hour: 12 }); await settle(); w.base(); w.run(6); const [X, Y] = w.me, town = createTown(file()), p0 = w.life.diagnostics().poses; let far = 0, seen = 0;
  for (let k = 0; k < 3600; k++) { // 一分鐘、每秒 4 格，繞 10×10 的方圈
    const s = k / 15 % 40, f = s % 10; w.me = [[f, 10, 10 - f, 0][s / 10 | 0] + X, [0, f, 10, 10 - f][s / 10 | 0] + Y]; if (k % 15 === 0) w.sight(); w.frame(1000 / 60); const d = w.check();
    for (const p of d.people) { const a = town.now(town.agents[p.i], w.server), e = w.ents.get(p.gid), o = a && town.where(a, d.u, {}); if (!o?.on || Math.hypot(o.x - w.me[0], o.y - w.me[1]) < 6) continue; seen++; far = Math.max(far, Math.hypot(e.position[0] - o.x, e.position[1] - o.y)); } // 6 格內可能正在側身讓路
  }
  const per = (w.life.diagnostics().poses - p0) / 3600; assert.ok(per < 20, `每格問 ${per.toFixed(1)} 次`); assert.ok(seen > 3000 && far < 1e-6, `${seen} 人次，最多差 ${far} 格`); assert.deepEqual([w.popped, w.gone], [0, 0]);
});

void test('沒人看就不做：關眼、切到背景、離開世界樹——計算、計時器、下載都是 0；回來直接在當下的位置', async t => {
  const timers = ['setTimeout', 'setInterval', 'requestAnimationFrame'].map(k => { const was = globalThis[k]; let n = 0; globalThis[k] = (...a) => { n++; return was?.(...a); }; t.after(() => { globalThis[k] = was; }); return () => n; });
  const w = world({ hour: 12 }); await settle(); w.base(); w.run(6); const quiet = why => { const a = w.life.diagnostics().poses, d = w.decodes.length; for (let k = 0; k < 50; k++) { w.ms += 1000; w.server += 1000; } assert.deepEqual([w.life.diagnostics().poses - a, w.decodes.length - d], [0, 0], why); };
  quiet('切到背景'); w.frame(50); w.run(2); const p = w.life.diagnostics().poses; w.run(10); const per = (w.life.diagnostics().poses - p) / 200; assert.ok(per < 90, `每格算 ${per.toFixed(0)} 個位置`);
  w.leave(); quiet('關眼、離開世界樹'); w.base('prontera'); for (let k = 0; k < 100; k++) w.life.frame(); quiet('在別的城'); assert.deepEqual(timers.map(n => n()), [0, 0, 0], '沒有自己的計時器');
});

void test('伺服器時刻：心跳（每 10 秒）只會把它往前校，慢到的那一筆不會讓時鐘倒退；手機睡著醒來也補得回來', () => {
  const app = playerPageSource(), from = app.indexOf('  const serverClock = ms =>'), step = app.slice(from, app.indexOf('  stream.addEventListener(', from)) + 'serverClock(data.timestamp);', root = { performance: { now: () => root.p }, p: 0 }; root.globalThis = root; vm.createContext(root);
  const beat = (p, timestamp) => { root.p = p; root.data = { timestamp }; vm.runInContext(`{${step}}`, root); return root.roServerTime && serverNow(root.roServerTime, p); };
  assert.equal(beat(0, undefined), undefined, '第一包沒帶時刻：還沒有'); assert.equal(beat(0, 5000), 5000, '下一包帶了就有（正式機 12/25：開頁第一包沒有 ts，城裡一直沒人走）'); root.roServerTime = { serverMs: 10000 - 900, localMs: 1000 }; // 第一筆因為頁面在忙，晚了 0.9 秒才處理
  assert.equal(beat(2000, 10950), 10950, '晚 0.05 秒的心跳比較準：換它'); assert.equal(beat(12000, 20600), 20950, '晚 0.4 秒的心跳：不理'); assert.equal(beat(13000, 90000), 90000, '手機睡著，自己的時鐘停過：跳到現在'); assert.equal(beat(14000, undefined), 91000);
});

void test('一直跟著同一位：等他停下來才有反應，轉過來看你、冒一個表情；再跟下去換一個；只在自己的手機上，行程不變', async () => {
  let found = 0; for (const hour of [7, 9.5, 11, 13, 16, 18, 20]) {
    const w = world({ hour }); await settle(); w.base(); w.run(4); for (let k = 0; k < 1800 && !w.shown().some(p => p.go); k++) w.frame(); const g = w.shown().filter(p => p.go)[0], seen = [], c = data.cast.find(v => v.id === g.id);
    for (let k = 0; k < 4000 && seen.length < 2; k++) {
      const p = w.shown().find(v => v.i === g.i); if (!p) break;
      if (dist(p, { x: w.me[0], y: w.me[1] }) > 2.5) w.me = [Math.round(p.x + Math.sign(w.me[0] - p.x) * 2), Math.round(p.y + Math.sign(w.me[1] - p.y))]; w.sight(); w.log.length = 0; w.frame();
      const d = w.life.diagnostics(); if (d.followed !== g.id || d.noticed <= seen.length) continue; // 旁邊剛好有別人同路，跟到的是他
      const e = w.log.find(v => v.e === 'emo' && v.id === p.gid); assert.equal(d.people.find(v => v.i === g.i).go, false, '停下來才回頭'); assert.equal(e.emo, seen.length ? ({ quick: 7, cat: 3 })[c.kind] ?? 4 : 1);
      w.run(0.5); const v = w.ents.get(p.gid), to = Math.atan2(w.me[1] - v.position[1], w.me[0] - v.position[0]), S = [[0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1], [1, 0], [1, -1]][v.direction]; if (w.shown().find(q => q.i === g.i)?.go === false) assert.ok(Math.cos(to - Math.atan2(S[1], S[0])) > 0.7, '臉朝玩家'); seen.push(e.emo);
    }
    found += seen.length;
  }
  assert.ok(found >= 4, `${found} 次`);
});
test('★玩家點人（使用者 12/26）：點到誰就是誰；點自己、空地、站著的 NPC、旁邊的真人都不算，照舊走路；叫住正在趕路的人，停一下再沿原路趕上，不瞬移、不離開原路', async () => {
  const BOX = { left: 0, top: 0, width: 390, height: 844 }, px = (w, x, y) => [(1 + (x - w.me[0]) / 3.8) / 2 * 390, (1 - (y - w.me[1] - 1) * 0.1) / 2 * 844 - 30]; let hits = 0, stops = 0, empty = 0, near = 0; const id = hit => hit?.q.gid ?? null, same = (a, b, why) => assert.ok(a === b, `${why}：${a}，該是 ${b}`) /* 只比編號：居民身上掛著整座城，交給 assert 比物件，失敗時會把整座城展開成文字，吃光電腦的記憶體（12/26） */, kinds = new Set();
  for (const hour of [7, 9, 11, 13, 15, 17, 19, 21]) {
    const w = world({ hour }); await settle(); let host; w.base(); w.life.greet(h => { host = h; return { frame() {}, enter() {}, leave() {}, drop() {}, coming: () => false, pose: (g, o) => o }; }); w.run(4);
    const all = () => [...w.ents.values()].map(e => px(w, e.position[0], e.position[1])), clear = (x, y) => all().every(([i, j]) => Math.abs(i - x) > 60 || Math.abs(j - y) > 180);
    if (all().every(([i, j]) => Math.abs(i - 195) > 60 || Math.abs(j - px(w, ...w.me)[1]) > 180)) same(id(host.at(...px(w, ...w.me), BOX)), null, `${hour} 點：點到自己`);
    for (let x = 20; x < 390; x += 50) for (let y = 40; y < 844; y += 60) if (clear(x, y) && (Math.abs(x - 195) > 60 || Math.abs(y - 340) > 180)) { empty++; same(id(host.at(x, y, BOX)), null, `${hour} 點：空地 ${x},${y}`); }
    for (let k = 0; k < 40; k++) {
      w.run(3); const L = w.shown().filter(p => w.inside(p.x, p.y) && (w.ents.get(p.gid)?.effectColor[3] ?? 0) === 1);
      for (const p of L) { const e = w.ents.get(p.gid), [x, y] = px(w, e.position[0], e.position[1]), hit = host.at(x, y, BOX); if (L.some(q => q !== p && Math.abs(q.x - p.x) < 1.2 && Math.abs(q.y - p.y) < 4) || dist(p, { x: w.me[0], y: w.me[1] }) < 4) continue; const still = HUB_NPCS.npcs.some(n => !movers.has(n[0]) && Math.abs(n[1] - p.x) < 1.2 && Math.abs(n[2] - p.y) < 4); if (still) continue; same(id(hit), p.gid, `${hour} 點`); hits++; if (hit.q.at.go) { near++; same(id(host.at(x + 33, y, BOX)), p.gid, '走動中的人，偏 33 點也算'); } const m = host.mind(hit.q); kinds.add(m.why); if (m.why === 'chat' || m.why === 'friend') assert.ok(m.who); if (m.why === 'free') continue; if (!p.go || stops > 5) continue;
        const q = hit.q, trail = [], twin = structuredClone({ x: q.at.x, y: q.at.y }); host.pause(q); let was = twin, stood = 0, caught = 0; const town = createTown(data), a = town.agents[q.a.i], lap = () => { const v = town.now(a, w.server), o = {}; town.where(v, town.time(w.server), o); return o; }; trail.push([q.at.x, q.at.y]);
        for (let f = 0; f < 280 && q.on; f++) { w.frame(); const o = lap(); trail.push([o.x, o.y]); const e2 = w.ents.get(q.gid); if (!e2) break; const now = { x: q.at.x, y: q.at.y }, step = dist(now, was); assert.ok(step < 0.36, `一格走 ${step.toFixed(2)}`); if (step < 1e-6 && f < 60) stood++; assert.ok(trail.some(([i, j]) => Math.hypot(i - now.x, j - now.y) < 0.35), '離開原路'); was = now; if (f > 60 && q.lag === 0) { caught = f; assert.ok(dist(now, o) < 0.4); break; } }
        if (!q.on) continue; assert.ok(stood >= 45 && caught, `停 ${stood} 格、${caught} 格後趕上`); stops++; break; }
    }
  }
  assert.ok(near > 5 && empty > 50 && hits > 60 && stops >= 2 && kinds.has('free') && kinds.size >= 4, JSON.stringify([empty, hits, stops, [...kinds]]));
  const w = world(); await settle(); let host; w.base(); w.life.greet(h => { host = h; return { frame() {}, enter() {}, leave() {}, drop() {}, coming: () => false, pose: (g, o) => o }; }); w.run(8); const n = HUB_NPCS.npcs.find(v => !movers.has(v[0]) && w.inside(v[1], v[2])); if (n) same(id(host.at(...px(w, n[1], n[2]), BOX)), null, '站著的 NPC');
});
test('天上有東西（流星雨）：走路的人停下腳步、轉向那個方位，看完沿原路接著走；不是居民的回 false', async () => {
  let done = 0; for (const hour of [9, 13, 17]) {
    const w = world({ hour }); await settle(); w.base(); w.run(4); assert.equal(w.life.watch(123, [0, 1], 4500), false);
    for (let k = 0; k < 40 && !done; k++) { w.run(3); const p = w.shown().find(q => q.go && w.inside(q.x, q.y)); if (!p) continue; const e = w.ents.get(p.gid), at = () => [e.position[0], e.position[1]];
      assert.equal(w.life.watch(p.gid, [0, 1], 4500), true); w.run(1); const was = at(); if (!w.ents.has(p.gid)) continue; w.run(2.5); if (!w.ents.has(p.gid)) continue; assert.ok(Math.hypot(at()[0] - was[0], at()[1] - was[1]) < 0.05, '站住了'); assert.equal(e.direction, 4, '朝北看'); let last = at(), most = 0; for (let f = 0; f < 90 && w.ents.has(p.gid); f++) { w.frame(); most = Math.max(most, Math.hypot(at()[0] - last[0], at()[1] - last[1])); last = at(); } assert.ok(most < 0.36, `一格走 ${most}`); done++; }
  }
  assert.ok(done >= 1, `${done}`);
});

test('★手指比滑鼠粗（12/30）：誰都沒點中才找旁邊最近的居民；擦邊算、兩人之間取近的、遠的空地照舊走路；直接點中的怪、地上的東西、真人、自己都不搶', async () => {
  const BOX = { left: 0, top: 0, width: 390, height: 844 }, [mx, my] = HUB_NPCS.arrival, list = [[84, mx - 2, my + 2], [85, mx + 2, my + 2], [89, mx + 1, my - 4], [86, mx + 3, my + 2], [97, mx - 2, my - 4]], key = ([c, x, y]) => `g8l_hub:${c}:${x},${y}`, can = new Set(list.slice(0, 4).map(key));
  const w = world({ list, mine: () => false, load: () => ({ ...file(), cast: file().cast.map(c => ({ ...c, at: null })) }) }); w.server = at(3); await settle(); w.base(); let g, host, hush = null; const px = (x, y) => [(1 + (x - w.me[0]) / 3.8) / 2 * 390, (1 - (y - w.me[1] - 1) * 0.1) / 2 * 844 - 30], who = (x, y) => host.at(x, y, BOX)?.q.p.who ?? null;
  w.life.greet(h => { host = h; return (g = createGreeter({ ...h, lines: id => (can.has(id) ? { hi: ['你好。'], bye: ['走。'], re: Array(5).fill([[3, 'flee', '好。'], [3, 'flee', '好。']]) } : null), words: async () => ({ hi: ['你好。'] }), knows: id => can.has(id), hushed: () => hush, allowed: () => true, say() {}, bar: { open() {}, close() {} }, roll: () => 0.99 })); }); w.run(3); for (let k = 0; k < 80 && w.shown().length; k++) w.run(3);
  assert.equal(w.shown().length, 0, '走路的人都走了，只剩站著的'); const [a, b, c, d, mute] = list, A = px(a[1], a[2]), B = px(b[1], b[2]), C = px(c[1], c[2]), M = px(mute[1], mute[2]);
  // 命中範圍（手機直式 390 點寬）：往左一點一點移，量到哪裡為止
  let edge = 0; while (who(A[0] - edge - 1, A[1]) === key(a)) edge++; const cell = 390 / 3.8 / 2, direct = Math.max(LIFE.finger, cell * 0.6); assert.equal(edge, Math.floor(cell * 0.3 + LIFE.slack), `左右各 ${edge} 點`); assert.ok(edge > direct + 8, `比原來的 ${direct.toFixed(0)} 點寬`);
  let under = 0; while (who(A[0], A[1] + under + 1) === key(a)) under++; assert.equal(under, 30 + 8 + LIFE.slack, '腳下（A 在腳上面 30 點）'); assert.equal(who(A[0] - edge - 2, A[1]), null, '再遠就是走路'); assert.equal(g.tap(A[0] - edge - 2, A[1], BOX), false);
  // 兩人靠近，都沒直接點中：取近的，和名單先後無關
  for (const [t, one] of [[0.2, b], [0.8, d]]) assert.equal(who(B[0] + cell * t, B[1] + 30 + 12), key(one), `腳下偏 ${t} 格`);
  assert.equal(who(...M), null, '不在名單上的照舊擋著'); assert.equal(who(...px(...w.me)), null, '自己');
  const side = [C[0] + direct + 5, C[1] + 20], here = [c[1] + (direct + 5) / cell, c[2]]; assert.equal(who(...side), key(c)); w.things = [[here]]; assert.equal(who(...side), null, '直接點中怪'); w.things = [[here, 0.6]]; assert.equal(who(...side), null, '地上的東西'); assert.equal(who(side[0], C[1]), key(c), '東西很矮，點在它上方就不擋'); w.things = []; w.people = [here]; w.run(1); assert.equal(who(...side), null, '真人'); w.people = []; w.frame();
  const wider = [C[0] - direct - 4, C[1] + 20]; assert.equal(who(...wider), key(c)); hush = { quiet: true, hi: ['汪！'], emo: 3 }; assert.equal(who(...wider), null, '還不能聊的不放寬'); assert.equal(who(...C), key(c), '直接點到照舊看你一眼'); hush = null;
  // 按下時點到、放開時交給 tap；按下時沒點到，放開時有人也不算
  assert.equal(g.tap(...C, BOX, null), false); assert.equal(g.tap(5, 5, BOX, g.aim(...C, BOX)), true); w.life.take({ e: 'out', id: g.aim(...A, BOX)?.q.gid }); assert.equal(who(...A), null);
});
test('★按下到放開之間人不見了（站著的服務人員離開視野、換圖；走動的人收掉）：照舊走路，不報錯，不跳橫幅', async () => {
  const BOX = { left: 0, top: 0, width: 390, height: 844 }, [mx, my] = HUB_NPCS.arrival, row = [90, mx - 2, my + 2], bars = [], id = `g8l_hub:90:${mx - 2},${my + 2}`;
  for (const gone of ['離開視野，圖還在淡出', '換圖', '圖收掉了', '關眼']) {
    const w = world({ list: [row], mine: () => false, load: () => ({ ...file(), cast: file().cast.map(c => ({ ...c, at: null })) }) }); w.server = at(3); await settle(); w.base(); let g; const p = [(1 + (row[1] - w.me[0]) / 3.8) / 2 * 390, (1 - (row[2] - w.me[1] - 1) * 0.1) / 2 * 844 - 30];
    w.life.greet(h => (g = createGreeter({ ...h, lines: () => ({ hi: ['你好。'], bye: ['走。'], re: Array(5).fill([[3, 'flee', '好。'], [3, 'flee', '好。']]) }), words: async () => ({ hi: ['你好。'] }), knows: v => v === id, allowed: () => true, say() {}, bar: { open: v => bars.push(v), close() {} }, roll: () => 0.99 }))); w.run(3); for (let k = 0; k < 80 && w.shown().length; k++) w.run(3);
    const aimed = g.aim(...p, BOX); assert.equal(aimed?.q.p.who, id, '按下時點到'); if (gone === '換圖') w.life.enter('prt_fild08'); else if (gone === '關眼') w.life.clear(); else if (gone === '圖收掉了') w.ents.delete(aimed.q.gid); else w.life.take({ e: 'out', id: aimed.q.gid });
    assert.equal(g.tap(...p, BOX, aimed), false, gone); await settle(); assert.equal(g.diagnostics().name, null, gone); assert.deepEqual([bars, w.warned], [[], []], gone);
  }
});
test('★走動的居民連點 10 次：手指按 0.12～0.3 秒才放開、偏一點，按下那一刻算', async () => {
  const BOX = { left: 0, top: 0, width: 390, height: 844 }, px = (w, x, y) => [(1 + (x - w.me[0]) / 3.8) / 2 * 390, (1 - (y - w.me[1] - 1) * 0.1) / 2 * 844 - 30]; let tries = 0, now = 0, was = 0;
  for (const hour of [7, 9, 11, 13, 15, 17, 19, 21]) {
    const w = world({ hour }); await settle(); let host; w.base(); w.life.greet(h => { host = h; return { frame() {}, enter() {}, leave() {}, drop() {}, coming: () => false, pose: (g, o) => o }; }); w.run(4);
    for (let k = 0; k < 40 && tries < 60; k++) {
      w.run(3); const L = w.shown().filter(p => p.go && w.inside(p.x, p.y) && (w.ents.get(p.gid)?.effectColor[3] ?? 0) === 1), p = L.find(v => [...w.ents.values()].every(e => e.GID === v.gid || Math.hypot(e.position[0] - v.x, (e.position[1] - v.y) / 2) > 2.5) && dist(v, { x: w.me[0], y: w.me[1] }) > 4); if (!p) continue;
      const e = w.ents.get(p.gid), [x, y] = px(w, e.position[0], e.position[1]), off = [-36, 30, -24, 38, 0, 34][tries % 6], aimed = host.at(x + off, y, BOX); tries++; w.frame(120 + tries % 4 * 60); if (aimed?.q.gid === p.gid && host.here(aimed)) now++;
      if (w.ents.has(p.gid)) { const [x2] = px(w, e.position[0], e.position[1]); if (Math.abs(x + off - x2) <= LIFE.moving) was++; }
    }
  }
  assert.ok(tries >= 10, `${tries} 次`); assert.equal(now, tries, `${tries} 次中 ${now}`); assert.ok(was < now, `原本 ${was}`); console.log(`走動的居民：點 ${tries} 次，原本中 ${was}，現在中 ${now}`);
});

test('★站著不動的 NPC（使用者 12/29）：擠在一起也點得準，點到誰就是誰；沒在名單上的照舊不算；轉過來、聊完轉回去，位置一格都不動；走出視野就收', async () => {
  const BOX = { left: 0, top: 0, width: 390, height: 844 }, [mx, my] = HUB_NPCS.arrival, list = [[84, mx - 2, my + 2], [85, mx - 1, my + 2], [86, mx, my + 2], [89, mx + 2, my - 3], [97, mx + 2, my + 5]], key = ([c, x, y]) => `g8l_hub:${c}:${x},${y}`, can = new Set(list.slice(0, 4).map(key)), px = (w, x, y) => [(1 + (x - w.me[0]) / 3.8) / 2 * 390, (1 - (y - w.me[1] - 1) * 0.1) / 2 * 844 - 30], bars = [];
  const w = world({ list, mine: () => false, load: () => ({ ...file(), cast: file().cast.map(c => ({ ...c, at: null })) }) }); w.server = at(3); await settle(); w.base(); let g, host, hush = null; const who = hit => hit?.q.p.who ?? null, same = (a, b, why) => assert.ok(a === b, `${why}：${a}，該是 ${b}`);
  w.life.greet(h => { host = h; return (g = createGreeter({ ...h, lines: id => (can.has(id) ? { hi: ['你好。'], bye: ['走。'], re: Array(5).fill([[3, 'flee', '好。'], [3, 'flee', '好。']]) } : null), words: async () => ({ hi: ['你好。'] }), knows: id => can.has(id), hushed: () => hush, allowed: () => true, say() {}, bar: { open: id => bars.push(id), close() {} }, roll: () => 0.99 })); }); w.run(3); for (let k = 0; k < 60 && w.shown().length; k++) w.run(3); // 等走路的人都經過
  const move = w.shown().map(p => w.ents.get(p.gid)), alone = (x, y) => move.every(e => !e || Math.abs(e.position[0] - x) > 2 || Math.abs(e.position[1] - y) > 6); let n = 0; for (const row of list) { if (!alone(row[1], row[2])) continue; n++; for (const dx of [-12, 0, 12]) same(who(host.at(px(w, row[1], row[2])[0] + dx, px(w, row[1], row[2])[1], BOX)), can.has(key(row)) ? key(row) : null, `偏 ${dx} 點`); } assert.ok(n >= 3, '擠在一起的都測到');
  const row = list[3], e = [...w.ents.values()].find(v => v.job === 89); e.direction = 6; assert.equal(g.tap(...px(w, row[1], row[2]), BOX), true); await settle(); w.run(1); await settle(); w.run(1); assert.deepEqual(bars, [key(row)]); assert.notEqual(e.direction, 6, '轉過來'); assert.deepEqual(e.position.slice(0, 2), [row[1], row[2]]);
  g.answer(3); w.run(6); assert.deepEqual([e.direction, ...e.position.slice(0, 2)], [6, row[1], row[2]], '轉回去、沒走動');
  hush = { quiet: true, hi: ['汪！'], emo: 3 }; w.log.length = 0; assert.equal(g.tap(...px(w, row[1], row[2]), BOX), true); w.run(1); assert.notEqual(e.direction, 6, '還不能聊的也看你一眼'); assert.ok(w.log.some(v => v.e === 'emo' && v.id === e.GID && v.emo === 3)); assert.equal(bars.length, 1); w.run(6); assert.deepEqual([e.direction, ...e.position.slice(0, 2)], [6, row[1], row[2]]); hush = null;
  g.tap(...px(w, row[1], row[2]), BOX); await settle(); w.run(1); g.hold(60000); w.life.take({ e: 'out', id: e.GID }); assert.equal(g.diagnostics().name, null, '他不見了：聊天收掉'); assert.ok(w.log.every(v => ['in', 'out', 'emo'].includes(v.e)));
});
test('★室內（沒有劇本的圖）：開了劇情，劇情的人點得到、會轉過來說話，晚一步才開也一樣；沒有人自己跑來、不抓劇本、不擋載入畫面；沒開就完全照舊', async () => {
  const BOX = { left: 0, top: 0, width: 390, height: 844 }, home = 'test_in', hero = [50, 50], list = [[84, 48, 52], [85, 52, 52]], key = `${home}:84:48,52`, px = (x, y) => [(1 + (x - hero[0]) / 3.8) / 2 * 390, (1 - (y - hero[1] - 1) * 0.1) / 2 * 844 - 30];
  let open = true; const room = (peopled, late) => { const w = world({ home, list, hero, mine: () => false }), said = [], bars = []; let g = null, host = null; w.loads = 0;
    const mount = () => w.life.greet(h => { host = h; return (g = createGreeter({ ...h, peopled: map => open && peopled && map === home, lines: id => (id === key ? { hi: ['你好。'], bye: ['走。'], re: [] } : null), words: async () => ({ hi: ['請坐。'] }), knows: id => open && peopled && id === key, allowed: () => true, say: (_, text) => said.push(text), bar: { open: id => bars.push(id), close() {} }, roll: () => 0 })); });
    if (late) { w.base(); mount(); } else { mount(); w.base(); } return { w, said, bars, mount, tap: at => g.tap(...at, BOX), at: p => host.at(...p, BOX) }; };
  for (const late of [false, true]) { const { w, said, bars, tap, at } = room(true, late); await settle(); assert.equal(w.life.waiting(), false); const before = w.loads; w.run(3); assert.equal(w.loads, before, '沒有劇本就不去抓');
    assert.equal(tap(px(52, 52)), false, '不在名單上的人照舊擋著、點了是走路'); assert.equal(tap(px(48, 52)), true); assert.equal(at(px(48, 52)).q.p.who, key); await settle(); w.run(1); assert.deepEqual([said, bars], [['請坐。'], [key]]); const e = [...w.ents.values()].find(v => v.job === 84); assert.notEqual(e.direction, 0, '轉過來看玩家'); assert.deepEqual(e.position.slice(0, 2), [48, 52], '人不動');
    w.leave(); w.base(); w.run(900, null, 200); assert.deepEqual([bars.length, w.shown().length, w.standing(), w.warned], [1, 0, 0, []], '十五分鐘沒有人自己跑來'); }
  const none = room(false); none.w.run(3); assert.equal(none.w.life.diagnostics().on, false); assert.equal(none.tap(px(48, 52)), false);
  open = false; const slow = room(true); slow.w.run(1); assert.equal(slow.tap(px(48, 52)), false); open = true; slow.w.run(1); assert.equal(slow.tap(px(48, 52)), true, '劇情後來才到：不用重新進圖');
  const gone = room(true, false); gone.w.leave(); gone.mount(); assert.equal(gone.w.life.diagnostics().on, false, '已經離開那張圖：不打開');
});
