// G8L-211 野外的天翼主角（odin-hero-field.mjs）：假舞台、假時鐘。橫幅跟著打、打倒留下來、路過的時刻、斷界與吃力時讓路
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FIELD, createHeroField, passAt, passWho } from '../ops/ro-stack/dashboard/odin-hero-field.mjs';

const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8'), faces = JSON.parse(read('hero-faces.json')), SELF = 3, GID = 1960090000, FRAME = 50, DAY = Date.UTC(2026, 11, 26, 4);
const heroIds = Object.keys(faces).filter(id => faces[id].mob);
function entity(id, x, y, type, job) { return { GID: id, objecttype: type, _job: job, position: [x, y, 0], direction: 0, action: 0, ACTION: { DIE: 8 }, animation: { tick: 1 }, walk: {}, effectColor: [1, 1, 1, 1], setAction(a) { this.action = a.action; this.animation.tick++; } }; }
function stage({ start = DAY, chat = true, decode = done => done(), store = new Map() } = {}) {
  let t = 1000; const map = new Map(), log = [], drawn = [], loaded = new Set(), w = { log, drawn, map, hunting: true, striking: false, amount: 1, elites: new Set(), store, opened: [], camera: { modelView: new Float32Array(16) }, wall: () => false, scans: 0, now: () => t }, Entity = { TYPE_PC: 0, TYPE_MOB: 5, TYPE_NPC: 6 };
  const hero = entity(SELF, 100, 100, Entity.TYPE_PC); map.set(SELF, hero); w.hero = hero;
  const note = name => (...a) => { log.push([name, t, ...a]); return true; }, card = { fight: { show: note('fight'), strike: note('strike'), hp: note('hp'), lose: note('lose'), leave: note('gone'), fold: note('fold') }, show: note('show'), say: note('say'), face: note('face'), close: note('close'), destroy: note('destroy') };
  const classes = new Set(), layer = { classList: { toggle: (c, on) => classes[on ? 'add' : 'delete'](c) } }; w.classes = classes;
  const doc = { createElement: tag => { const n = { tag, classList: { add() {}, remove() {} }, setAttribute() {}, querySelector: () => ({}), addEventListener: (type, fn) => { if (type === 'click') w.tap = fn; } }; return n; } };
  const legacy = event => { drawn.push(event); if (event.e === 'in') map.set(event.id, entity(event.id, event.x, event.y, event.kd === 'mob' ? Entity.TYPE_MOB : event.kd === 'pc' ? Entity.TYPE_PC : Entity.TYPE_NPC, event.cls)); if (event.e === 'out') map.delete(event.id); return true; };
  const parts = { Camera: w.camera, EntityManager: { get: id => map.get(id), remove: id => map.delete(id), forEach: fn => { w.scans++; map.forEach(fn); } }, Entity, Session: { Entity: hero, AID: SELF }, Altitude: { TYPE: { WALKABLE: 1 }, getCellType: (x, y) => (w.wall(x, y) ? 0 : 1), getCellHeight: () => 0 }, local: event => w.field.draw(event, legacy),
    look: { loaded: c => loaded.has(c), decode: (c, done) => decode(() => { loaded.add(c); done(); }), keep: note('keep') }, clock: () => start + t, hunting: () => w.hunting, striking: () => w.striking, amount: () => w.amount, elite: job => w.elites.has(job) };
  w.field = createHeroField({ parts, card, layer, faces, charId: () => 9, doc, now: () => t, store: { getItem: k => w.store.get(k) ?? null, setItem: (k, v) => w.store.set(k, v) },
    chat: chat && { about: id => (id === 19004 ? null : `名${id}`), open: async o => { w.opened.push(o); return { close: note('chat-closed') }; } } });
  w.say = event => w.field.draw({ at: 0, ...event }, legacy); w.run = (ms, each) => { for (const end = t + ms; t < end; t += FRAME) { w.field.frame(); each?.(map.get(GID), t); } }; w.names = () => log.map(r => r[0]); w.last = name => log.findLast(r => r[0] === name); w.guest = () => map.get(GID);
  w.fight = (cls = 22281) => { w.say({ e: 'in', id: 7001, kd: 'mob', cls, x: 106, y: 104 }); }; w.beat = (n = 10) => { for (let k = 0; k < n; k++) w.say({ e: 'act', s: SELF, t: 7001, dmg: 1 }); }; w.kill = () => w.say({ e: 'out', id: 7001, why: 1 }); return w;
}
const far = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

void test('★橫幅跟著打：出現就滑入；放招從舞台真的換動作那一格起算，不是收到事件；一下掉一格', () => {
  const w = stage(); w.run(200); w.fight(); assert.deepEqual(w.last('fight')[2], { id: 19001, hp: 10 });
  w.run(300); w.say({ e: 'skl', s: 7001, t: SELF, sk: 136, amo: 924, dmg: 1 }); w.run(250); assert.equal(w.last('strike'), undefined); const at = w.now(); w.map.get(7001).animation.tick++; w.run(FRAME); assert.deepEqual(w.last('strike').slice(1), [at, 924]); for (let k = 0; k < 6; k++) { w.say({ e: 'skl', s: 7001, t: SELF, sk: 184 + k, amo: 700, dmg: 1 }); w.run(FRAME); w.map.get(7001).animation.tick++; w.run(2000 - FRAME); } { const at = w.log.filter(r => r[0] === 'strike').map(r => r[1]); assert.equal(at.length, 2); assert.ok(at.every((v, k) => !k || v - at[k - 1] >= 4500)); } w.say({ e: 'hp', id: 7001, hp: 10, mhp: 10 });
  w.beat(3); assert.equal(w.last('hp')[2], 7); w.say({ e: 'act', s: SELF, t: 7001, dmg: 0 }); assert.equal(w.last('hp')[2], 7); w.say({ e: 'hp', id: 7001, hp: 5, mhp: 10 }); assert.equal(w.last('hp')[2], 5); // 伺服器說的血量為準
  w.say({ e: 'out', id: 7001, why: 3 }); assert.equal(w.names().at(-1), 'gone'); assert.equal(w.guest(), undefined); // 時間到走了：不留人
});
void test('★打倒後原地留下同一個人：先認輸、再變成聊天橫幅；40 秒沒理他說一句、走開、收掉；全程不送伺服器', () => {
  const w = stage(); w.run(200); w.fight(); w.run(2000); w.beat(); w.map.get(7001).position = [103, 102, 0]; w.kill(); assert.equal(w.last('lose')[2].next.text, faces[19001].after); assert.ok(w.last('lose')[2].next.actions);
  w.run(500); assert.equal(w.guest(), undefined); /* 怪還跪著 */ w.run(200); assert.equal(w.guest()._job, faces[19001].walk); assert.deepEqual(w.guest().position.slice(0, 2), [103, 102]); w.run(500); assert.equal(w.guest().effectColor[3], 1);
  assert.deepEqual(w.drawn.filter(e => e.e === 'emo').map(e => [e.id, e.emo])[0], [GID, 4]); const t0 = w.now(); w.run(39000); assert.equal(w.last('say'), undefined); w.run(4000); assert.equal(w.last('say')[2], faces[19001].bye);
  assert.ok(w.last('say')[1] - t0 >= 39000); w.run(8000); assert.equal(w.guest(), undefined); assert.ok(w.names().includes('close')); assert.equal(w.field.state().guest, null);
});
void test('★主角走開他跟上：不瞬移、最後停在旁邊；主角傳送很遠，從外圍再走過來', () => {
  const w = stage(); w.run(200); w.fight(); w.beat(); w.map.get(7001).position = [102, 100, 0]; w.kill(); w.run(3000); w.hero.position = [112, 100, 0]; let was = [...w.guest().position];
  w.run(4000, g => { assert.ok(far(g.position, was) <= FRAME / FIELD.run * 1.5 + 0.01); was = [...g.position]; }); assert.ok(far(w.guest().position, w.hero.position) <= FIELD.follow);
  w.hero.position = [300, 300, 0]; w.run(FRAME * 3); const g = w.guest(); assert.ok(g && far(g.position, w.hero.position) >= 6); w.run(4000); assert.ok(far(w.guest().position, w.hero.position) <= FIELD.follow);
});
void test('★聊天：只多帶「在野外」和「剛輸給你」；聊的時候一直留著，結束就走；旁觀的人不說輸給你；沒有人設的不出按鈕', async () => {
  const w = stage(); w.run(200); w.fight(); w.beat(); w.kill(); w.run(2500); w.tap(); await new Promise(r => setTimeout(r, 250)); const o = w.opened[0]; assert.deepEqual([o.npc, o.scene], [{ id: 19001, name: '名19001' }, { where: 'field', beaten: true }]);
  o.stay(120000); w.run(60000); assert.ok(w.guest()); o.done(); w.run(12000); assert.equal(w.guest(), undefined);
  const v = stage(); v.run(200); v.map.set(4, entity(4, 105, 104, 0)); v.fight(); assert.equal(v.last('fight'), undefined); v.kill(); v.run(1000); assert.equal(v.last('show'), undefined); v.run(1500); assert.equal(v.last('show')[2].text, faces[19001].after); v.tap(); await new Promise(r => setTimeout(r, 250)); assert.equal(v.opened[0].scene.beaten, false); // 別人的主角怪
  const x = stage(); x.run(200); x.fight(22288); x.beat(); x.kill(); assert.deepEqual(x.last('lose')[2].next, { text: faces[19004].rest, actions: null });
});
void test('★聊到一半換圖：他跟過來；沒在聊就收掉；沉浸一關，人、橫幅、聊天全部收掉，之後每格什麼都不做', async () => {
  const w = stage(); w.run(200); w.fight(); w.beat(); w.kill(); w.run(2500); w.tap(); await new Promise(r => setTimeout(r, 250)); w.opened[0].stay(1e6); w.map.delete(GID); w.field.reset(); w.hero.position = [50, 50, 0]; w.run(5000); assert.ok(far(w.guest().position, w.hero.position) <= FIELD.follow); assert.equal(w.last('destroy'), undefined);
  w.hunting = false; w.run(FRAME); assert.equal(w.guest(), undefined); assert.ok(w.last('destroy') && w.last('chat-closed')); const n = w.log.length, s = w.scans, d = w.drawn.length; w.run(3600000); assert.deepEqual([w.log.length, w.scans, w.drawn.length], [n, s, d]);
  const v = stage(); v.run(200); v.fight(); v.beat(); v.kill(); v.run(3000); v.map.delete(GID); v.field.reset(); v.run(2000); assert.equal(v.guest(), undefined); assert.ok(v.last('destroy'));
});
void test('★斷界演出（含負片）時橫幅整層讓開，打倒的話演完才出；手機吃力：收大橫幅、按鈕不掃光', () => {
  const w = stage(); w.run(200); w.fight(); w.striking = true; w.run(100); assert.ok(w.classes.has('is-aside')); assert.equal(w.field.busy(), true); w.beat(); w.kill(); w.run(6000); assert.equal(w.last('lose'), undefined); assert.ok(w.guest()); w.striking = false; w.run(100); assert.ok(w.last('lose')); assert.ok(!w.classes.has('is-aside')); w.run(39000); assert.equal(w.last('say'), undefined); // 40 秒從橫幅出來算
  const v = stage(); v.run(200); v.fight(); v.amount = 0; v.run(100); assert.ok(v.classes.has('hc-lite')); assert.ok(v.last('fold')); assert.equal(v.field.busy(), true);
});
void test('★路過的時刻：角色編號＋日期算出來、重算一樣；每 30 分鐘一次、相隔 10～50 分鐘；不同角色不同時刻；14 位都輪得到', () => {
  const k0 = Math.floor(DAY / FIELD.slot), times = Array.from({ length: 480 }, (_, k) => passAt(9, k0 + k)), gaps = times.slice(1).map((t, k) => (t - times[k]) / 60000); assert.equal(times[3], passAt(9, k0 + 3)); assert.ok(Math.min(...gaps) >= 10 && Math.max(...gaps) <= 50); assert.ok(Math.abs(gaps.reduce((a, b) => a + b) / gaps.length - 30) < 1);
  assert.notDeepEqual(times.slice(0, 5), Array.from({ length: 5 }, (_, k) => passAt(10, k0 + k))); assert.equal(new Set(times.map((_, k) => passWho(9, k0 + k, heroIds))).size, 14); for (let k = 0; k < 50; k++) assert.notEqual(passWho(9, k, heroIds, passWho(9, k, heroIds)), passWho(9, k, heroIds));
});
const slotOf = ms => Math.floor(ms / FIELD.slot), before = (ms = 5000) => passAt(9, slotOf(DAY)) - 1000 - ms;
void test('★路過：時間到才來，走到主角旁邊開口、橫幅出來；同一格只來一次，重新整理也不重來；沒到時間每格不查任何東西', () => {
  const w = stage({ start: before(60000) }); w.run(50000); const s = w.scans; w.run(8000); assert.equal(w.scans, s); assert.equal(w.guest(), undefined); w.run(6000); assert.ok(w.guest()); w.run(5000); const f = Object.values(faces).find(v => v.walk === w.guest()._job); assert.equal(w.last('show')[2].text, f.pass); assert.ok(far(w.guest().position, w.hero.position) <= FIELD.greet);
  w.run(60000); assert.equal(w.guest(), undefined); assert.equal(w.names().filter(n => n === 'show').length, 1); const again = stage({ start: before(-90000), store: w.store }); again.run(60000); assert.equal(again.guest(), undefined); w.hunting = false; w.run(100); w.hunting = true; w.run(120000); assert.equal(w.names().filter(n => n === 'show').length, 1);
});
void test('★不能來就延後：打王、斷界；離主角怪不到 10 分鐘也不來；延後超過 15 分鐘這次算了；主角怪來了，路過的先走', () => {
  const w = stage({ start: before() }); w.say({ e: 'in', id: 50, kd: 'mob', cls: 1086, x: 103, y: 100 }); w.elites.add(1086); w.run(60000); assert.equal(w.guest(), undefined); w.say({ e: 'out', id: 50, why: 1 }); w.striking = true; w.run(20000); assert.equal(w.guest(), undefined); w.striking = false; w.run(8000); assert.ok(w.guest());
  w.fight(); w.run(FRAME); assert.equal(w.field.state().guest.phase, 'leave'); assert.ok(w.last('fight')); w.beat(); w.kill(); w.run(700); assert.equal(w.guest()._job, faces[19001].walk);
  const v = stage({ start: before() }); v.run(200); v.fight(); v.say({ e: 'out', id: 7001, why: 3 }); v.run(9 * 60000); assert.equal(v.guest(), undefined); v.run(70000, g => { if (g) v.came = true; }); assert.ok(v.came);
  const x = stage({ start: before() }); x.striking = true; x.run(15 * 60000 + 9000); x.striking = false; x.run(60000); assert.equal(x.guest(), undefined); assert.equal(x.field.state().slot, slotOf(DAY) + 1);
});
void test('★走路就要踏步：位置一動，動作一定是走路、里程跟著加同樣的長度、一格格換張；走開每格 330 毫秒；14 位穿的都是有走路動作的外觀（站著的那份只有站立和招牌動作，拿去移動就是滑的）', () => {
  const TW = JSON.parse(readFileSync(new URL('../docs/project-control/odin-rbl-tw-npc.json', import.meta.url), 'utf8')).npc; for (const id of heroIds) { assert.equal(TW[faces[id].walk], `${TW[id]}_walk`, faces[id].name); assert.notEqual(faces[id].walk, Number(id)); }
  const CYCLE = 1.5, w = stage({ start: before() }), looks = new Set(Object.values(faces).map(f => f.walk)); let was = null, moved = 0, slow = 0, frames = new Set();
  w.run(70000, (g, t) => { if (!g) { was = null; return; } assert.ok(looks.has(g._job)); const now = { x: g.position[0], y: g.position[1], s: g.walk.dist ?? 0, a: g.action }; const d = was ? Math.hypot(now.x - was.x, now.y - was.y) : 0;
    if (d > 1e-6) { assert.ok(now.a === 1 || was.a === 1, `第 ${t} 毫秒在滑`) /* 停下的那一格走完最後一小段 */; if (now.a === 1 && was.a === 1 && now.s >= was.s) { assert.ok(Math.abs(now.s - was.s - d) < 0.02 + d * 0.45, `${now.s - was.s} ${d}`); } moved += d; frames.add(Math.floor(now.s / CYCLE * 10) % 10); if (w.field.state().guest?.phase === 'leave') { slow++; assert.ok(d <= FRAME / 330 * 1.5, `走太快 ${d}`); } } else if (was) assert.notEqual(now.a === 1 && was.a === 1 && now.s === was.s, true, '原地踏步'); was = now; });
  assert.ok(moved > 10 && slow > 20); assert.equal(frames.size, 10);
});
void test('路過的人不停在鏡頭和主角中間：鏡頭在哪一邊，他就停在另一邊或旁邊；只剩那一邊走得到就照樣停', () => {
  for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (let n = 0; n < 4; n++) { const w = stage({ start: passAt(9, slotOf(DAY) + n) - 6000 }); w.camera.modelView[2] = x; w.camera.modelView[10] = y; w.run(13000); const g = w.guest(); assert.ok(g, `${x},${y}`); w.run(3000); const [a, b] = w.guest().position; assert.ok(x * (a - 100) + y * (b - 100) <= 0.4, `${a},${b}`); }
  const w = stage({ start: before() }); w.camera.modelView[2] = 1; w.wall = x => x <= 100; w.hero.position = [101, 100, 0]; w.run(20000); assert.ok(w.guest());
});
void test('圖解不開、四周走不過來：安靜放棄，不留空橫幅；圖晚到就晚一點現身', () => {
  const w = stage({ start: before(), decode: () => {} }); w.run(60000); assert.equal(w.guest(), undefined); assert.equal(w.field.state().guest, null); assert.equal(w.last('show'), undefined);
  const v = stage({ start: before() }); v.wall = (x, y) => far([x, y], [100, 100]) > 1; v.run(30000); assert.equal(v.guest(), undefined); assert.equal(v.field.state().guest, null);
  let go; const x = stage({ decode: done => { go = done; } }); x.run(200); x.fight(); x.beat(); x.kill(); x.run(1000); assert.equal(x.guest(), undefined); go(); x.run(100); assert.ok(x.guest());
});
void test('資料：14 位都有路過、休息、道別的話（14 字內、中文）、走路圖與重擊時刻；平衡器表有這一項、舞台有接、樣式不模糊底下', () => {
  assert.equal(heroIds.length, 14); for (const id of heroIds) { const f = faces[id]; for (const k of ['hi', 'lose', 'after', 'pass', 'rest', 'bye']) { assert.ok(f[k] && [...f[k]].length <= 14, `${f.name} ${k}`); assert.doesNotMatch(f[k], /[A-Za-z]/); } assert.ok(f.walk >= 19370, f.name); assert.doesNotMatch(f.rest + f.pass, /聊/); }
  assert.ok(read('odin-rbl-stage.mjs').includes("immersive.reel.steady() === 'held'"), '按下節奏圈就變負片，那時還沒出招：也要讓路'); assert.match(read('odin-rbl-stage.mjs'), /heroField\.draw\(event/); assert.match(read('odin-hero-field.mjs'), /amount\('card'\)/); assert.doesNotMatch(read('hero-card.css'), /backdrop-filter/); assert.doesNotMatch(read('odin-hero-field.mjs'), /fetch\(|setInterval|setTimeout/);
});
void test('★一般居民的臉：每位能聊的人都有橫幅用的臉；檔名帶雜湊、沒有的表情給平常；主角照舊', async () => {
  const { portraitOf } = await import('../ops/ro-stack/dashboard/hero-card.mjs'), J = f => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8')), town = J('../public/ro/data/town-faces.json'), people = J('../ops/ro-stack/npc-chat-people.json'), all = { ...town, ...faces }, src = portraitOf(all);
  for (const p of people) { const u = src(p.id, 'calm'); assert.match(u, faces[p.id] ? /tw-face\/\d+-calm\.webp$/ : /tw-face\/\d+-calm\.[0-9a-f]{16}\.webp$/, p.name); assert.equal(all[p.id].name, p.name); assert.match(all[p.id].color, /^#[0-9a-f]{6}$/); assert.equal(all[p.id].town, p.town); }
  assert.equal(Object.keys(town).filter(id => faces[id] || !people.some(p => String(p.id) === id)).length, 0); assert.equal(src(101, 'angry'), src(101, 'calm')); assert.notEqual(src(19164, 'angry'), src(19164, 'calm')); assert.match(src(19000, 'calm', true), /19000-calm-big\.webp$/); assert.equal(src(12345), null);
  assert.ok(Object.values(town).every(f => !f.mob)); // 一般居民不是野外對手
});
