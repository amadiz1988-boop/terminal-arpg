// G8L-211 野外的天翼主角（odin-hero-field.mjs）：假舞台、假時鐘。橫幅跟著打、打倒留下來、路過的時刻、斷界與吃力時讓路
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FIELD, createHeroField, passAt, passWho } from '../ops/ro-stack/dashboard/odin-hero-field.mjs';
import { GREET, createGreeter } from '../ops/ro-stack/dashboard/odin-town-greet.mjs';
import { createTravel } from '../ops/ro-stack/dashboard/odin-town-travel.mjs';
import LINES from '../ops/ro-stack/dashboard/odin-greet-lines.mjs'; import TRIP from '../ops/ro-stack/dashboard/odin-trip-lines.mjs';
import { taiwanDay } from '../ops/ro-stack/npc-chat.mjs';

const read = f => readFileSync(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8'), faces = JSON.parse(read('hero-faces.json')), SELF = 3, GID = 1960090000, FRAME = 50, DAY = Date.UTC(2026, 11, 26, 4);
const heroIds = Object.keys(faces).filter(id => faces[id].mob);
function entity(id, x, y, type, job) { return { GID: id, objecttype: type, _job: job, position: [x, y, 0], direction: 0, action: 0, ACTION: { DIE: 8 }, animation: { tick: 1 }, walk: {}, effectColor: [1, 1, 1, 1], setAction(a) { this.action = a.action; this.animation.tick++; } }; }
function stage({ start = DAY, chat = true, list = [], away = () => true, decode = done => done(), store = new Map(), polite, loaded = new Set() } = {}) {
  let t = 1000; const map = new Map(), log = [], drawn = [], w = { diary: [], voiced: [], primed: [], talking: false, playing: false, log, drawn, map, hunting: true, where: 'field', visible: true, striking: false, amount: 1, elites: new Set(), store, opened: [], camera: { modelView: new Float32Array(16) }, wall: () => false, scans: 0, now: () => t }, Entity = { TYPE_PC: 0, TYPE_MOB: 5, TYPE_NPC: 6 };
  const hero = entity(SELF, 100, 100, Entity.TYPE_PC); map.set(SELF, hero); w.hero = hero;
  const note = name => (...a) => { log.push([name, t, ...a]); return true; }, card = { fight: { show: note('fight'), strike: note('strike'), hp: note('hp'), lose: note('lose'), leave: note('gone'), fold: note('fold') }, show: note('show'), say: note('say'), face: note('face'), close: note('close'), destroy: note('destroy') };
  const classes = new Set(), layer = { classList: { toggle: (c, on) => classes[on ? 'add' : 'delete'](c) } }; w.classes = classes;
  const doc = { createElement: tag => { const n = { tag, classList: { add() {}, remove() {} }, setAttribute() {}, querySelector: () => ({}), addEventListener: (type, fn) => { if (type === 'click') w.tap = fn; } }; return n; } };
  const legacy = event => { drawn.push(event); if (event.e === 'in') map.set(event.id, entity(event.id, event.x, event.y, event.kd === 'mob' ? Entity.TYPE_MOB : event.kd === 'pc' ? Entity.TYPE_PC : Entity.TYPE_NPC, event.cls)); if (event.e === 'out') map.delete(event.id); return true; };
  const parts = { Camera: w.camera, EntityManager: { get: id => map.get(id), remove: id => map.delete(id), forEach: fn => { w.scans++; map.forEach(fn); } }, Entity, Session: { Entity: hero, AID: SELF }, Altitude: { TYPE: { WALKABLE: 1 }, getCellType: (x, y) => (w.wall(x, y) ? 0 : 1), getCellHeight: () => 0 }, local: event => w.field.draw(event, legacy),
    look: { loaded: c => loaded.has(c), decode: (c, done) => decode(() => { loaded.add(c); done(); }), keep: note('keep') }, clock: () => start + t, place: () => (w.hunting ? w.where : null), npc: { 19001: 'tw_a', 19370: 'tw_a_walk', 19357: 'tw_r', 19388: 'tw_r_walk', 100: 'ro', 19391: 'ro_walk', 19300: 'tw_s' }, striking: () => w.striking, playing: () => w.striking || w.playing, amount: () => w.amount, elite: job => w.elites.has(job) };
  const more = { ...faces, 19357: { name: '回收專員', color: '#888', faces: {} }, 100: { name: '尼歐', color: '#888', faces: {}, town: 'prontera' }, 19300: { name: '威拉', color: '#888', faces: {} } };
  w.field = createHeroField({ parts, card, layer, faces: more, charId: () => 9, shown: () => w.visible, residents: () => w.residents?.() ?? -Infinity, away, polite, note: (kind, row) => w.diary.push([kind, row.step, row.who, row.why, row.mode]), doc, now: () => t, store: { getItem: k => w.store.get(k) ?? null, setItem: (k, v) => w.store.set(k, v) },
    chat: chat && { busy: () => w.talking, speak: (id, text) => { w.voiced.push([t, id, text]); }, voice: { can: () => true, near: L => { w.primed.push(...L.map(([id, text]) => [t, id, text])); } }, list: () => list, about: id => (id === 19004 ? null : `名${id}`), open: async o => { w.opened.push(Object.assign(o, { at: t })); return { close: note('chat-closed') }; } } });
  w.say = event => w.field.draw({ at: 0, ...event }, legacy); w.run = (ms, each) => { for (const end = t + ms; t < end; t += FRAME) { w.greeter?.frame(); w.field.frame(); each?.(map.get(GID), t); } }; w.names = () => log.map(r => r[0]); w.last = name => log.findLast(r => r[0] === name); w.guest = () => map.get(GID);
  w.fight = (cls = 22281) => { w.say({ e: 'in', id: 7001, kd: 'mob', cls, x: 106, y: 104 }); }; w.beat = (n = 10) => { for (let k = 0; k < n; k++) w.say({ e: 'act', s: SELF, t: 7001, dmg: 1 }); }; w.kill = () => w.say({ e: 'out', id: 7001, why: 1 }); return w;
}
const far = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

void test('★橫幅跟著打：出現就滑入；放招從舞台真的換動作那一格起算，不是收到事件；一下掉一格', () => {
  const w = stage(); w.run(200); w.fight(); assert.deepEqual(w.last('fight')[2], { id: 19001, hp: 10 });
  w.run(300); w.say({ e: 'skl', s: 7001, t: SELF, sk: 136, amo: 924, dmg: 1 }); w.run(250); assert.equal(w.last('strike'), undefined); const at = w.now(); w.map.get(7001).animation.tick++; w.run(FRAME); assert.deepEqual(w.last('strike').slice(1), [at, 924]); for (let k = 0; k < 6; k++) { w.say({ e: 'skl', s: 7001, t: SELF, sk: 184 + k, amo: 700, dmg: 1 }); w.run(FRAME); w.map.get(7001).animation.tick++; w.run(2000 - FRAME); } { const at = w.log.filter(r => r[0] === 'strike').map(r => r[1]); assert.equal(at.length, 2); assert.ok(at.every((v, k) => !k || v - at[k - 1] >= 4500)); } w.say({ e: 'hp', id: 7001, hp: 10, mhp: 10 });
  w.beat(3); assert.equal(w.last('hp')[2], 7); w.say({ e: 'act', s: SELF, t: 7001, dmg: 0 }); assert.equal(w.last('hp')[2], 7); w.say({ e: 'hp', id: 7001, hp: 5, mhp: 10 }); assert.equal(w.last('hp')[2], 5); // 伺服器說的血量為準
  w.say({ e: 'out', id: 7001, why: 3 }); assert.equal(w.names().at(-1), 'gone'); w.run(10000); assert.equal(w.guest(), undefined); assert.equal(w.opened.length, 0); assert.deepEqual([w.last('show')[2].text, w.last('show')[2].actions, w.names().at(-1)], [faces[19001].bye, undefined, 'close']); // 時間到走了：不留人，用橫幅說一句道別再收
});
void test('★打倒後原地留下同一個人：先認輸、再直接開聊天窗（不用按「聊聊」）；沒理他的時間由聊天窗算，說完就走開、收掉；全程不送伺服器', () => {
  const w = stage(); w.run(200); w.fight(); w.run(2000); w.beat(); w.map.get(7001).position = [103, 102, 0]; w.kill(); assert.ok(w.last('lose'));
  w.run(500); assert.equal(w.guest(), undefined); /* 怪還跪著 */ w.run(200); assert.equal(w.guest()._job, faces[19001].walk); assert.deepEqual(w.guest().position.slice(0, 2), [103, 102]); w.run(500); assert.equal(w.guest().effectColor[3], 1);
  assert.deepEqual(w.drawn.filter(e => e.e === 'emo').map(e => [e.id, e.emo])[0], [GID, 4]); w.run(1000); const o = w.opened[0]; assert.deepEqual([o.greeting, o.idle, FIELD.quiet], [{ text: faces[19001].after, bye: faces[19001].bye }, 60000, 60000]); assert.equal(w.last('show')[2].actions, undefined); o.stay(120000); w.run(60000); assert.ok(w.guest()); assert.equal(w.last('say'), undefined); o.done({ why: 'idle' });
  w.run(8000); assert.equal(w.guest(), undefined); assert.ok(w.names().includes('close')); assert.equal(w.field.state().guest, null);
});
void test('★聊天時主角走開他跟上：不瞬移、最後停在旁邊；主角傳送很遠，從外圍再走過來', async () => {
  const w = stage(); w.run(200); w.fight(); w.beat(); w.map.get(7001).position = [102, 100, 0]; w.kill(); w.run(3000); await Promise.resolve(); w.opened[0].stay(1e6); w.hero.position = [112, 100, 0]; let was = [...w.guest().position];
  w.run(4000, g => { assert.ok(far(g.position, was) <= FRAME / FIELD.run * 1.5 + 0.01); was = [...g.position]; }); assert.ok(far(w.guest().position, w.hero.position) <= FIELD.follow);
  w.hero.position = [300, 300, 0]; w.run(FRAME * 3); const g = w.guest(); assert.ok(g && far(g.position, w.hero.position) >= 6); w.run(4000); assert.ok(far(w.guest().position, w.hero.position) <= FIELD.follow);
});
void test('★聊天：只多帶「在野外」和「剛輸給你」；聊的時候一直留著，結束就走；旁觀的人不說輸給你；沒有人設的不出按鈕', async () => {
  const w = stage(); w.run(200); w.fight(); w.beat(); w.kill(); w.run(2500); await Promise.resolve(); const o = w.opened[0]; assert.deepEqual([o.npc, o.scene], [{ id: 19001, name: '名19001' }, { where: 'field', beaten: true }]);
  o.stay(120000); w.run(60000); assert.ok(w.guest()); o.done(); w.run(12000); assert.equal(w.guest(), undefined);
  const v = stage(); v.run(200); v.map.set(4, entity(4, 105, 104, 0)); v.fight(); assert.equal(v.last('fight'), undefined); v.kill(); v.run(1000); assert.equal(v.last('show'), undefined); v.run(1500); assert.equal(v.last('show')[2].text, faces[19001].after); assert.equal(v.opened[0].scene.beaten, false); // 別人的主角怪
  const x = stage(); x.run(200); x.fight(22288); x.beat(); x.kill(); x.run(2500); assert.deepEqual([x.last('show')[2].text, x.last('show')[2].actions, x.opened.length], [faces[19004].rest, undefined, 0]); x.run(14000); assert.equal(x.last('say')[2], faces[19004].bye);
});
void test('★野外也要識相：按叉叉、聊天說不想聊就轉身走，今天不再來、10 分鐘內沒有別人；路過的主角走開 10 格不追；聊完不再補第二句道別', async () => {
  const begin = async (tap = true) => { const no = [], w = stage({ polite: { refused: id => no.push(['refused', id]), ignored: () => no.push(['ignored']), may: id => w.may?.(id) ?? true, calm: () => w.calm ?? true } }); w.no = no; w.run(200); w.fight(); w.beat(); w.kill(); w.run(2500); if (tap) { await Promise.resolve(); w.opened[0].stay(1e6); } return w; };
  const gone = (w, note) => { assert.equal(w.field.state().guest?.phase, 'leave', note); assert.ok(w.last('close')); const at = [...w.guest().position]; w.run(2500); assert.ok(!w.guest() || far(w.guest().position, at) >= 2, note); w.run(6000); assert.equal(w.guest(), undefined); assert.equal(w.last('say'), undefined, note); };
  const a = await begin(false); a.last('show')[2].shut(); assert.deepEqual(a.no, [['refused', '19001']]); gone(a, '叉叉');
  for (const [why, want] of [['x', [['refused', '19001']]], ['no', [['refused', '19001']]], ['mad', [['refused', '19001']]], ['idle', [['ignored']]], ['end', []], ['bye', []]]) { const w = await begin(); w.opened[0].done({ why, low: false }); assert.deepEqual(w.no, want, why); gone(w, why); }
  const b = await begin(false); b.hero.position = [100, 118, 0]; b.run(FRAME * 2); assert.deepEqual(b.no, []); assert.equal(b.field.state().guest.phase, 'stay'); { const ig = [], p = stage({ polite: { refused() {}, ignored: () => ig.push(1), may: () => true, calm: () => true } }); while (!p.last('show')) p.run(1000); p.hero.position = [100, 118, 0]; p.run(FRAME * 2); assert.equal(ig.length, 1); gone(p, '路過的，走開'); } // 打倒留下的跟著走，路過的不追
  const c = stage({ polite: { refused() {}, ignored() {}, may: () => false, calm: () => true } }); c.run(200); c.fight(); c.beat(); c.kill(); c.run(3000); assert.deepEqual(c.last('lose')[2].next, { text: faces[19001].bye }); assert.equal(c.guest(), undefined); c.run(4000); assert.ok(c.last('close')); assert.equal(c.opened.length, 0); // 今天拒絕過他：認輸、道別一句就走，不開窗
  const d = await begin(); d.hunting = false; d.run(FRAME); assert.deepEqual(d.no, []); // 關眼睛不算不理他
  const calm = { v: false }, e = stage({ polite: { refused() {}, ignored() {}, may: () => true, calm: () => calm.v } }); e.run(40 * 60000); assert.equal(e.last('show'), undefined); calm.v = true; e.run(70 * 60000); assert.ok(e.last('show'));
});
void test('★聊到一半換圖：他跟過來；眼睛一關，人、橫幅、聊天全部收掉，之後每格什麼都不做', async () => {
  const w = stage(); w.run(200); w.fight(); w.beat(); w.kill(); w.run(2500); await Promise.resolve(); w.opened[0].stay(1e6); w.map.delete(GID); w.field.reset(); w.hero.position = [50, 50, 0]; w.run(5000); assert.ok(far(w.guest().position, w.hero.position) <= FIELD.follow); assert.equal(w.last('destroy'), undefined);
  w.hunting = false; w.run(FRAME); assert.equal(w.guest(), undefined); assert.ok(w.last('destroy') && w.last('chat-closed')); const n = w.log.length, s = w.scans, d = w.drawn.length; w.run(3600000); assert.deepEqual([w.log.length, w.scans, w.drawn.length], [n, s, d]);
});
void test('★斷界演出（含負片）時橫幅整層讓開，打倒的話演完才出；手機吃力：收大橫幅、按鈕不掃光', () => {
  const w = stage(); w.run(200); w.fight(); w.striking = true; w.run(100); assert.ok(w.classes.has('is-aside')); assert.equal(w.field.busy(), true); w.beat(); w.kill(); w.run(6000); assert.equal(w.last('lose'), undefined); assert.equal(w.guest(), undefined); /* 人也等演完才站起來 */ w.striking = false; w.run(100); assert.ok(w.last('lose')); assert.ok(w.guest()); assert.ok(!w.classes.has('is-aside')); assert.equal(w.opened.length, 0); w.run(2000); assert.equal(w.opened.length, 1); // 認輸演完才開窗
  const v = stage(); v.run(200); v.fight(); v.amount = 0; v.run(100); assert.ok(v.classes.has('hc-lite')); assert.ok(v.last('fold')); assert.equal(v.field.busy(), true);
});
// ── 打倒主角一定留下來找玩家聊（使用者 12/30）。每一種都要：直接開聊天窗、第一句已經先載好、60 秒的規則交給窗、他站在旁邊、紀錄有一筆 ──
function stays(w, note, { id = 19001, from = w.now(), n = 0, near = FIELD.follow + 2 } = {}) { // from：從什麼時候起算（倒下，或演完）
  w.run(from + 4000 - w.now()); const g = w.guest(), o = w.opened[n]; assert.equal(g?._job, faces[id].walk, note); assert.ok(far(g.position, w.hero.position) <= near, `${note}：離主角 ${far(g.position, w.hero.position)} 格`);
  assert.ok(o, `${note}：沒開聊天窗`); assert.deepEqual([o.npc.id, o.greeting.text, o.greeting.bye, o.idle], [id, faces[id].after, faces[id].bye, FIELD.quiet], note); assert.ok(o.at >= from, note);
  for (const text of [o.greeting.text, o.greeting.bye]) assert.ok(w.primed.some(p => p[2] === text && p[0] < o.at), `${note}：「${text}」沒有先載`); assert.ok(w.diary.some(d => d[1] === 'stay' && d[2] === id), note);
  o.stay(110000); w.run(60000); assert.ok(w.guest(), `${note}：聊到一半不見了`); assert.ok(far(w.guest().position, w.hero.position) <= near, note); o.done({ why: 'idle', spoke: false }); w.run(12000); assert.equal(w.guest(), undefined, note); assert.deepEqual(w.diary.at(-1).slice(1, 4), ['left', id, 'idle'], note); assert.equal(w.opened.length, n + 1, note);
}
void test('★打倒後掛機照樣往下一隻去：他跟著走、窗不收（12/30 的原因）；主角的位置與動作沒有人碰', () => {
  for (const speed of [2, 4, 6]) { const w = stage(); w.run(200); w.fight(); w.beat(); w.kill(); const from = w.now(), run = w.run; w.run = ms => { for (const end = w.now() + ms; w.now() < end;) { w.hero.position[1] += speed * FRAME / 1000; run(FRAME); } }; stays(w, `每秒 ${speed} 格`, { from, near: speed < 6 ? FIELD.follow + 2 : FIELD.lost }); assert.ok(w.drawn.every(e => e.id !== SELF)); assert.equal(w.hero.action, 0); }
});
void test('★只開奧丁之眼（沒進狩獵沉浸）：一樣開聊天窗；沒有對戰橫幅、沒有路過的；從沉浸切出來也留著，路過的照舊收掉', () => {
  const w = stage(); w.where = 'eye'; w.run(200); w.fight(); w.beat(); w.kill(); assert.equal(w.last('fight'), undefined); stays(w, '只開眼'); assert.ok(w.diary.every(d => d[4] === 'full')); assert.equal(w.opened[0].scene.where, 'field');
  const z = stage(); z.where = 'eye'; z.visible = false; z.run(200); z.fight(); z.beat(); z.kill(); z.run(40000); assert.equal(z.opened.length, 0); assert.ok(z.guest()); z.visible = true; stays(z, '小畫面，後來轉成全螢幕'); const u = stage(); u.where = 'eye'; u.visible = false; u.run(200); u.fight(); u.beat(); u.kill(); u.run(80000); assert.equal(u.guest(), undefined); assert.deepEqual([u.opened.length, u.diary.at(-1)[3]], [0, 'small']); // 小畫面會蓋到底部選單：不開窗
  const v = stage(); v.where = 'eye'; v.run(3 * 3600000); assert.equal(v.last('show'), undefined); assert.equal(v.field.state().guest, null); // 路過的規則不放寬
  const x = stage(); x.run(200); x.fight(); x.beat(4); x.where = 'eye'; x.run(100); assert.equal(x.names().at(-1), 'destroy'); x.beat(6); x.kill(); stays(x, '打到一半離開沉浸');
  const y = stage(); while (!y.last('show')) y.run(1000); y.where = 'eye'; y.run(100); assert.equal(y.guest(), undefined); assert.ok(y.last('destroy'));
});
void test('★斷界：一刀殺死（傷害和死亡同一包）、演出中被打倒、演的時候角色走遠，都等演完再站出來開窗', () => {
  for (const [note, beats, walk] of [['一刀', 1, 0], ['演出中倒下', 10, 0], ['演的時候走了 14 格', 10, 14], ['演的時候走了 40 格', 10, 40]]) {
    const w = stage(); w.run(200); w.fight(); w.striking = true; w.run(FRAME); w.beat(beats); w.kill(); w.run(3000); w.hero.position[1] += walk; w.run(3000); assert.equal(w.guest(), undefined); assert.equal(w.opened.length, 0); w.striking = false; stays(w, note);
  }
});
void test('★不搶窗：正在比斷界或指滅、別的視窗蓋著、別的聊天開著，都等結束再開；等多久都不走', () => {
  for (const [note, on, off] of [['在比', w => { w.playing = true; }, w => { w.playing = false; }], ['蓋著', w => { w.visible = false; }, w => { w.visible = true; }], ['別的聊天', w => { w.talking = true; }, w => { w.talking = false; }]]) {
    const w = stage(); w.run(200); w.fight(); w.beat(); w.kill(); on(w); w.run(90000); assert.equal(w.opened.length, 0, note); assert.ok(w.guest(), note); off(w); stays(w, note);
  }
});
void test('★怪群圍著：旁邊都站滿也留；沒跟上記錄（換圖、讓位、第二位主角）的，看得到就算；圖還沒解好也先開窗', () => {
  const w = stage(); w.run(200); let id = 8000; for (let x = 97; x <= 103; x++) for (let y = 97; y <= 103; y++) if (x !== 100 || y !== 100) w.say({ e: 'in', id: id++, kd: 'mob', cls: 1002, x, y }); w.fight(); w.beat(); w.kill(); stays(w, '怪群');
  const v = stage(); v.run(200); v.fight(); v.say({ e: 'in', id: 7002, kd: 'mob', cls: 22282, x: 103, y: 103 }); v.beat(); v.kill(); stays(v, '兩位同時在，先倒的那位');
  const x = stage({ decode() {} }); x.run(200); x.fight(); x.beat(); x.kill(); x.run(3000); assert.equal(x.opened.length, 1); assert.equal(x.guest(), undefined); x.opened[0].done({ why: 'x' }); x.run(100); assert.equal(x.field.state().guest, null);
});
void test('★切走再回來：他還在就接著打；倒下後才切走，回來他跟過來；切走時人沒了，用橫幅道別', () => {
  const back = w => { w.map.delete(GID); w.map.delete(7001); w.field.reset(); };
  const a = stage(); a.run(200); a.fight(); a.beat(4); back(a); a.run(500); a.fight(); a.run(500); assert.equal(a.diary.filter(d => d[1] === 'met').length, 1); assert.equal(a.last('fight')[2].hp, 6); a.beat(6); a.kill(); stays(a, '回來再打倒'); assert.equal(a.log.filter(r => r[0] === 'show' && r[2].text === faces[19001].bye).length, 0);
  const b = stage(); b.run(200); b.fight(); b.beat(); b.kill(); b.run(1000); back(b); stays(b, '倒下後切走');
  const e = stage(); e.run(200); e.fight(); e.beat(); e.kill(); e.run(3000); e.opened[0].stay(1e6); back(e); e.run(4000); assert.ok(e.guest()); assert.equal(e.opened.length, 1); assert.equal(e.last('chat-closed'), undefined); // 窗開著時換圖：窗不關、人跟過來
  const c = stage(); c.run(200); c.fight(); c.beat(4); back(c); c.run(2500); assert.equal(c.last('show'), undefined); c.run(1000); assert.equal(c.last('show')[2].text, faces[19001].bye); assert.ok(c.voiced.some(v => v[2] === faces[19001].bye)); c.run(4000); assert.equal(c.names().at(-1), 'close'); assert.ok(c.diary.some(d => d[1] === 'left' && d[3] === 'scene'));
  const d = stage(); d.run(200); d.map.set(4, entity(4, 105, 104, 0)); d.fight(); d.say({ e: 'out', id: 7001, why: 3 }); d.run(10000); assert.equal(d.last('show'), undefined); // 別人的主角怪走了：不關我的事
});
void test('★正在跟別人聊：不打斷；聊完那位先走，打倒的主角再走過來開窗，說的是打倒後那句', async () => {
  const w = stage(); while (!w.last('show')) w.run(1000); const other = w.field.state().guest.who, cls = other === '19001' ? 22282 : 22281, id = other === '19001' ? 19002 : 19001; w.tap(); await new Promise(r => setTimeout(r, 250)); assert.equal(w.opened[0].greeting, undefined); assert.equal(w.opened[0].idle, undefined); w.opened[0].stay(1e6); w.fight(cls); w.beat(); w.kill(); w.run(20000); assert.equal(w.field.state().guest.who, other); assert.equal(w.opened.length, 1); assert.equal(w.last('close'), undefined);
  w.opened[0].done({ why: 'end' }); for (let k = 0; k < 400 && w.opened.length < 2; k++) w.run(FRAME); assert.deepEqual([w.opened[1].npc.id, w.opened[1].greeting.text], [id, faces[id].after]); assert.deepEqual(w.diary.map(d => d[1]), ['met', 'beaten', 'wait', 'stay']);
});
void test('★玩家回了話：紀錄多一筆；按叉叉照「今天別再來」', () => {
  const no = [], w = stage({ polite: { refused: id => no.push(id), ignored() {}, may: () => true, calm: () => true } }); w.run(200); w.fight(); w.beat(); w.kill(); w.run(2500); w.opened[0].stay(1e6); w.opened[0].done({ why: 'x', spoke: true }); assert.deepEqual(no, ['19001']); assert.deepEqual(w.diary.map(d => [d[1], d[3]]), [['met', undefined], ['beaten', undefined], ['stay', undefined], ['talk', undefined], ['left', 'x']]);
});
void test('手機紀錄收得下這一種：最近 8 筆不被水位擠掉，正常離開也送；名字、文字不收', async () => {
  const { createHuntDiary, normalizeHuntDiag, takeHuntDiary } = await import('../ops/ro-stack/dashboard/odin-hunt-diary.mjs'), m = new Map(), storage = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
  const diary = createHuntDiary({ storage, win: {} }); for (let k = 0; k < 10; k++) diary.note('hero', { step: 'left', who: 19000 + k, why: 'idle', mode: 'full', name: '波里斯' }); for (let k = 0; k < 40; k++) diary.note('tick', { up: k }); diary.note('hide');
  const rows = JSON.parse(m.get('odin.hunt.diary')).filter(r => r.kind === 'hero'); assert.deepEqual(rows.map(r => r.who), [19002, 19003, 19004, 19005, 19006, 19007, 19008, 19009]); assert.deepEqual(Object.keys(rows[0]).toSorted(), ['kind', 'mode', 'step', 't', 'who', 'why']);
  const page = new Map(m), out = takeHuntDiary({ getItem: k => page.get(k) ?? null, setItem() {}, removeItem() {} }); assert.equal(out.unclean, false); assert.equal(out.rows.length, 8); assert.equal(normalizeHuntDiag(out).rows.length, 8);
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
  assert.ok(read('odin-rbl-stage.mjs').includes("immersive.reel.steady() === 'held'"), '按下節奏圈就變負片，那時還沒出招：也要讓路'); assert.match(read('odin-rbl-stage.mjs'), /heroField\.draw\(one/); assert.match(read('odin-hero-field.mjs'), /amount\('card'\)/); assert.doesNotMatch(read('hero-card.css'), /backdrop-filter/); assert.doesNotMatch(read('odin-hero-field.mjs'), /fetch\(|setInterval|setTimeout/);
});
void test('★一般居民的臉：每位能聊的人都有橫幅用的臉；檔名帶雜湊、沒有的表情給平常；主角照舊', async () => {
  const { portraitOf } = await import('../ops/ro-stack/dashboard/hero-card.mjs'), J = f => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8')), town = J('../public/ro/data/town-faces.json'), people = J('../ops/ro-stack/npc-chat-people.json'), all = { ...town, ...faces }, src = portraitOf(all);
  for (const p of people) { const u = src(p.id, 'calm'); assert.match(u, faces[p.id] ? /tw-face\/\d+-calm\.webp$/ : /tw-face\/\d+-calm\.[0-9a-f]{16}\.webp$/, p.name); assert.equal(all[p.id].name, p.name); assert.match(all[p.id].color, /^#[0-9a-f]{6}$/); assert.equal(all[p.id].town, p.town); }
  const known = new Set([...people, ...J('../ops/ro-stack/npc-chat-locals.json')].map(p => String(p.id))); assert.deepEqual(Object.keys(town).filter(id => faces[id] || !known.has(id) && !/^\d+-\d+-calm\./.test(town[id].faces.calm)), []); const own = Object.entries(town).filter(([id]) => !known.has(id)); assert.ok(own.length > 300); // 劇情人物各有自己的臉（檔名 97-3-calm）：鍵是「地圖:外觀:x,y」，一人一張，公開檔不寫是誰
  assert.equal(new Set(own.map(([, f]) => f.faces.calm)).size, own.length); for (const [id, f] of own) { assert.match(id, /^[\w@-]+:\d+:\d+,\d+$/); assert.deepEqual(Object.keys(f), ['color', 'faces', 'big'], id); assert.match(f.faces.calm, /^\d+-\d+-calm\.[0-9a-f]{16}\.webp$/); assert.match(f.big.calm, /^\d+-\d+-calm-big\.[0-9a-f]{16}\.webp$/); assert.equal(src(id, 'happy', 'bust'), src(id, 'calm', 'big')); }
  const look = J('../public/ro/data/look-faces.json'); // 站著的居民用的臉：鍵是外觀編號，公開檔只有顏色和帶雜湊的檔名，不寫是誰
  const { _as, _no, _town, ...looks } = look, at = /^[\w@-]+:\d+:\d+,\d+$/, held = new Set(_no); // 同外觀共用的三欄：指定哪一張、哪些人不借、每張地圖的底色
  for (const [id, to] of Object.entries(_as)) { assert.match(id, at); assert.ok(looks[to] || town[to], to); assert.ok(!held.has(id) && !town[id], id); }
  assert.equal(held.size, _no.length); for (const id of _no) { assert.match(id, at); assert.ok(!town[id], id); }
  for (const [map, color] of Object.entries(_town)) { assert.match(map, /^[\w@-]+$/); assert.match(color, /^#[0-9a-f]{6}$/); }
  // town-faces 的 98～101 是「人」的編號，不是外觀編號：找同外觀的臉要先看 look-faces
  for (const [id, f] of Object.entries(looks)) { assert.deepEqual(Object.keys(f), ['color', 'faces', 'big'], id); assert.ok(!all[id] || id < 200, id); for (const g of [f.faces, f.big]) for (const [m, u] of Object.entries(g)) assert.match(u, new RegExp(`^${id}(-[\\w@]+-\\d+-\\d+)?-${m === 'yield' ? 'sad' : m}(-big)?\\.[0-9a-f]{16}\\.webp$`)); }
  assert.equal(src(101, 'angry'), src(101, 'calm')); assert.notEqual(src(19164, 'angry'), src(19164, 'calm')); assert.match(src(19000, 'calm', 'big'), /19000-calm-big\.webp$/); assert.match(src(19000, 'calm', 'bust'), /19000-calm-bust\.webp$/); assert.equal(src(12345), null);
  assert.ok(Object.values(town).every(f => !f.mob)); // 一般居民不是野外對手
  assert.deepEqual(Object.entries(all).filter(([, f]) => f.flip).map(([id]) => Number(id)), [19002], '原圖右邊切斷的要翻面（量法 tools/flip.py）；重出名單別弄丟'); assert.match(read('hero-card.css'), /\.hc-is-flip :is\(\.hc-row, \.hc-chat\) \.hc-face img \{ scale: -1 1/); assert.match(read('hero-card.mjs'), /toggle\('hc-is-flip', Boolean\(who\.flip\)\)/);
  const L = portraitOf({ 'geffen:101:111,48': { faces: { calm: 'blob:x/1' }, big: { calm: 'blob:x/1' } } }); assert.equal(L('geffen:101:111,48', 'happy', 'bust'), 'blob:x/1'); assert.equal(L('geffen:101:111,49'), null); assert.equal(portraitOf({ a: { faces: { calm: 'data:image/png;base64,AA' } } })('a', 'shy', 'bust'), 'data:image/png;base64,AA'); assert.match(read('hero-card.css'), /\.hc-is-raw :is\(\.hc-row, \.hc-chat\) \{ --hc-tall: [^}]*round\(down[^}]*\* var\(--hc-px\) \/ 103\)/, '大家同一倍'); // 本地人：手機上現做的圖，網址照用
  const b = portraitOf({ 1: { faces: { calm: 'a.webp', shy: 'b.webp' }, big: { calm: 'c.webp' } } }, ''); assert.deepEqual([b(1, 'calm', 'bust'), b(1, 'shy', 'bust'), b(1, 'angry', 'big'), b(1, 'calm')], ['c.webp', 'b.webp', 'c.webp', 'a.webp']); // 大張：有就用，沒有就用一般的
});

// ── 城裡（使用者 12/25）──
const town = (o = {}) => { const w = stage(o); w.where = 'town'; return w; }, shows = w => w.log.filter(r => r[0] === 'show').map(r => r[2]), CASTLE = /樹|木屋|長椅|泉水|草地|屋簷/, day = w => (w.store.get('g8l-hero-day-9') ?? ':').split(':')[1].split(',').filter(Boolean);
void test('★城裡：這一格時間到了還沒遇過，到城後 10～20 秒走過來；遇過就不再來（野外遇過也算）；時間還沒到就等到那一刻', () => {
  const late = passAt(9, slotOf(DAY)) + 60000, w = town({ start: late }); w.run(9800); assert.equal(w.guest(), undefined); let came = 0; w.run(12000, g => { if (g) came ||= w.now(); }); assert.ok(came >= 11000 && came <= 21500, came); w.run(8000); assert.equal(shows(w).length, 1); assert.doesNotMatch(shows(w)[0].text, CASTLE);
  w.run(60000); assert.equal(w.guest(), undefined); w.field.reset(); w.run(60000); assert.equal(shows(w).length, 1); const out = stage({ start: late + 1000, store: w.store }); out.run(120000); assert.equal(shows(out).length, 0); // 換一座城、回野外、重新整理
  const v = town({ start: before(60000) }); v.run(55000); assert.equal(v.guest(), undefined); v.run(20000); assert.equal(shows(v).length, 1);
  const x = stage({ start: before() }); x.run(30000); assert.equal(shows(x).length, 1); x.where = 'town'; x.field.reset(); x.run(60000); assert.equal(shows(x).length, 1);
});
void test('★有居民的城一個都不來；正在野外聊的跟回去聊完；城裡聊天帶「在城裡」；橫幅那一層被視窗蓋住就等', async () => {
  const w = stage({ start: before() }); w.where = 'home'; w.run(120000); assert.equal(w.guest(), undefined); assert.equal(shows(w).length, 0); assert.equal(w.field.state().on, null);
  const v = town({ start: before() }); v.visible = false; v.run(60000); assert.equal(v.guest(), undefined); assert.equal(day(v).length, 0); v.visible = true; v.run(9000); assert.equal(shows(v).length, 1); v.tap(); await new Promise(r => setTimeout(r, 250)); assert.deepEqual(v.opened[0].scene, { where: 'town', beaten: false }); v.opened[0].stay(1e6); v.where = 'home'; v.run(FRAME); assert.equal(v.guest(), undefined); assert.ok(v.last('chat-closed'));
  const x = stage({ start: before() }); x.run(12000); x.tap(); await new Promise(r => setTimeout(r, 250)); x.opened[0].stay(1e6); x.where = 'home'; x.run(3000); assert.ok(x.guest()); x.opened[0].done(); x.run(12000); assert.equal(x.guest(), undefined);
});
void test('★一天最多 5 位（使用者 12/25）、都不同人，野外和城裡合計；第 6 次不來；重新整理仍記得；隔天歸零；打倒留下來的不算', () => {
  const store = new Map(), k0 = slotOf(DAY), who = []; const meet = (k, where) => { const w = stage({ start: passAt(9, k) - 5000, store }); w.where = where; w.run(40000); who.push(...shows(w).map(r => r.id)); return shows(w).length; };
  const N = FIELD.daily; assert.equal(N, 5); for (let k = 0; k < N; k++) assert.equal(meet(k0 + k, k % 2 ? 'town' : 'field'), 1); assert.equal(new Set(who).size, N); for (let k = N; k < N + 5; k++) assert.equal(meet(k0 + k, k % 2 ? 'town' : 'field'), 0); // 滿了以後，每次都是新的一頁
  const w = stage({ start: passAt(9, k0 + N) - 5000, store }); w.run(200); const next = w.field.state().slot * FIELD.slot; assert.notEqual(taiwanDay(next), taiwanDay(DAY)); assert.equal(taiwanDay(next - 1), taiwanDay(DAY)); const s = w.scans; w.run(600000); assert.equal(w.scans, s); // 滿了就睡到明天
  w.fight(); w.beat(); w.kill(); w.run(3000); assert.ok(w.guest()); assert.equal(day(w).length, N); assert.equal(meet(slotOf(next), 'town'), 1); const n = stage({ start: next, store }); assert.equal(day(n).length, 1);
  const z = stage({ start: before() }); z.fight(); z.run(200); z.beat(); z.kill(); z.run(50000); assert.equal(day(z).length, 0);
});
void test('走到一半被叫走、還沒開口：不算次數；同一頁一整天也只有 5 位', () => {
  const w = stage({ start: before() }); let g; for (let k = 0; k < 400 && !g; k++) { w.run(FRAME); g = w.guest(); } assert.ok(g); w.fight(); w.run(5000); assert.equal(day(w).length, 0);
  const v = stage({ start: DAY }); for (let k = 0; k < 11; k++) v.run(30 * 60000); assert.equal(shows(v).length, FIELD.daily); assert.equal(new Set(shows(v).map(r => r.id)).size, FIELD.daily);
});
void test('★名單：有人設又會走路的居民也會來，走路外觀照名字找；RO 本地人、不會走路的、畫面上已經有的不來；每位都有不提樹的話', () => {
  const seen = new Set(), list = [19357, 100, 19300]; for (let k = 0; k < 60; k++) { const w = town({ start: passAt(9, slotOf(DAY) + k) - 1000, list }); if (k % 2) for (const id of heroIds) w.map.set(Number(id), entity(Number(id), 150, 150, 6, k % 4 === 1 ? Number(id) : faces[id].walk)); w.run(35000); for (const r of shows(w)) { seen.add(r.id); if (k % 2) assert.equal(r.id, 19357); } }
  assert.ok(seen.has(19357) && !seen.has(100) && !seen.has(19300)); assert.ok(seen.size > 8);
  for (const id of [...heroIds, ...Object.keys(LINES)]) for (const kind of ['hi', 'bye']) { const L = ({ ...LINES[id], ...TRIP[id] })[kind].filter(s => !CASTLE.test(s)); assert.ok(L.length, `${id} ${kind}`); for (const s of L) assert.ok([...s].length <= 14 && !/[A-Za-z]/.test(s), s); }
});
void test('★外出時不說本城的招呼語（使用者 12/26）：會出門的每一位都有自己的 3 句；共用的不超過三分之一；野外、城裡真的跑，說出口的都不是他在自己城裡說的', () => {
  const plan = JSON.parse(readFileSync(new URL('../public/ro/data/town-life/travel.json', import.meta.url), 'utf8')), ids = [...plan.people.map(r => r.id), ...plan.out], home = new Set(Object.values(LINES).flatMap(v => v.hi)), all = Object.values(TRIP).flatMap(v => v.hi); assert.ok(ids.length > 50);
  for (const id of ids) assert.ok(TRIP[id], `${id} 會出門，缺外出的開場白（odin-trip-lines.mjs）`);
  for (const [id, v] of Object.entries(TRIP)) { assert.equal(new Set(v.hi).size, 3, id); assert.ok(v.hi.filter(s => all.filter(x => x === s).length > 1).length <= 1, `${id} 共用句太多`); for (const s of [...v.hi, ...v.bye ?? []]) { assert.ok([...s].length <= 14 && !/[A-Za-z]/.test(s) && !CASTLE.test(s) && !/歡迎|光臨|櫃台|人工智慧|模型|程式/.test(s), `${id} ${s}`); } for (const s of v.hi) assert.ok(!home.has(s), `${id} 本城的話：${s}`); }
  for (const [id, sound] of [[19311, /^[喵嗚]+$/], [19314, /^喵+$/], [19345, /^汪+$/], [19318, /^嘻+$/]]) for (const s of TRIP[id].hi) assert.match(s.replace(/（.*?）|[，。！？～…]/g, ''), sound, `${id} 不說人話：${s}`);
  const heard = new Set(); for (const where of ['town', 'field']) for (let k = 0; k < 60; k++) { const w = town({ start: passAt(9, slotOf(DAY) + k) - 1000, list: [19357] }); w.where = where; w.run(35000); for (const [, , id, text] of w.log.filter(r => r[0] === 'show').map(r => [0, 0, r[2].id, r[2].text])) { heard.add(id); assert.ok(TRIP[id].hi.includes(text) || (where === 'field' && text === faces[id]?.pass), `${where} ${id}：${text}`); assert.ok(!LINES[id]?.hi.includes(text)); } }
  assert.ok(heard.has(19357) && heard.size > 8);
});
void test('★只從正在外出的人裡挑：真的總表跑一天，來的都是那一刻不在城裡的人；沒人在外面就不來', () => {
  const travel = createTravel(JSON.parse(readFileSync(new URL('../public/ro/data/town-life/travel.json', import.meta.url), 'utf8'))); let met = 0, could = 0; // 假舞台只放主角：有主角在外面的時段才會有人來（真的還有居民，隨時至少一位：test-g211-town-life.mjs）
  for (let k = 0; k < 48; k++) { const start = passAt(9, slotOf(DAY) + k) - 5000, w = stage({ start, away: travel.away }); if ([0, 5000, 40000].every(d => heroIds.some(id => travel.away(Number(id), start + d)))) could++; w.run(40000); for (const r of shows(w)) { met++; for (const t of [start, start + 40000]) { assert.equal(travel.at(r.id, t).city, null); assert.ok(travel.away(r.id, t)); } } } assert.ok(could > 20 && met >= could, `該來 ${could} 次，來了 ${met} 次`);
  const n = stage({ start: before(), away: () => false }); n.run(60000); assert.equal(n.guest(), undefined); assert.equal(shows(n).length, 0); assert.match(read('app.js'), /away: travel\.away/);
});
void test('接線：舞台分得出城鎮與有居民的城；全開眼睛就載；不用全螢幕也看得到橫幅', async () => {
  const s = read('odin-rbl-stage.mjs'); assert.match(s, /map === 'g8l_hub' \|\| map === 'prontera' \? 'home' : mobHpBar\.town\(\) \? 'town'/); assert.match(read('app.js'), /residents: \(\) => odinGreetBar\?\.spoke\(\) \?\? -Infinity/); assert.match(read('app.js'), /&& odinHeroField\?\.quiet\(\) !== false/); assert.match(read('odin-greet-bar.mjs'), /spoke: \(\) => greeter\?\.spoke\(\)/); assert.match(read('app.js'), /function loadOdinExplore\(\) \{\n  loadOdinHeroField\(\);/); assert.match(read('hero-card.css'), /:has\(\.odin-explore:not\(\[hidden\]\)\)\) \.odin-hero-layer/);
  const { installMobHpBar } = await import('../ops/ro-stack/dashboard/odin-mob-hpbar.mjs'), info = name => JSON.parse(readFileSync(new URL(`../public/ro/data/map-info/${name}.json`, import.meta.url), 'utf8')), bar = installMobHpBar({ EntityManager: { render() {}, forEach() {} }, Entity: {}, load: info }), at = async name => { bar.map(name); await new Promise(r => setTimeout(r, 5)); return bar.town(); };
  assert.deepEqual([await at('geffen'), await at('prt_fild08'), await at('payon'), await at('沒有這張')], [true, false, true, false]);
});

// 有居民的城：真的居民打招呼（odin-town-greet.mjs）和真的路過，同一個時鐘，接法同 app.js
function lived(o = {}) {
  const w = town(o), actor = { p: { c: { id: 19009 } }, x: 107, y: 100, guest: null }; w.talks = []; w.both = 0; w.bar = false;
  w.greeter = createGreeter({ lines: LINES, allowed: () => w.field.quiet?.() !== false, bar: { open() { w.bar = true; w.talks.push(['居民', w.now()]); }, close() { w.bar = false; } }, walkable: () => true, now: w.now, roll: () => 0, people: () => (actor.guest ? [] : [{ q: actor, x: 107, y: 100, d: 7 }]), busy: () => [], next: (q, after) => ({ x: 107, y: 100, d: 4, t: after + 9000 }), hero: () => w.hero.position, emo() {}, say() {}, show: () => true });
  w.residents = () => w.greeter.spoke?.() ?? -Infinity; w.greeter.enter(); w.name = () => w.greeter.diagnostics().name; let was = 0; // 居民進城 30 秒後來、之後最短 2 分鐘
  w.go = ms => w.run(ms, g => { if (actor.guest) w.greeter.pose(actor.guest, {}); const n = shows(w).length; if (n > was) { was = n; w.talks.push(['路過', w.now()]); } if (g && w.field.state().guest?.phase !== 'leave' && ['come', 'wait', 'think', 'act', 'bye'].includes(w.name())) w.both++; }); return w;
}
void test('★有居民的城也來，和居民同時到點：一次只有一個人找玩家；在場、聊天時另一邊等著，兩次之間至少隔居民那套的最短間隔', async () => {
  const w = lived({ start: passAt(9, slotOf(DAY)) - 29500 }); w.go(20 * 60000); // 居民 30 秒、路過也 30 秒
  assert.ok(w.talks.some(r => r[0] === '居民') && w.talks.some(r => r[0] === '路過'), JSON.stringify(w.talks)); assert.equal(w.both, 0); for (const [k, r] of w.talks.entries()) if (k) assert.ok(r[1] - w.talks[k - 1][1] >= GREET.every[0], JSON.stringify(w.talks));
  const a = lived({ start: passAt(9, slotOf(DAY)) - 45000 }); for (let k = 0; k < 800 && !a.bar; k++) a.go(FRAME); assert.ok(a.bar); a.greeter.hold(200000); a.go(199000); assert.equal(shows(a).length, 0); a.go(GREET.every[0] - 5000); assert.equal(shows(a).length, 0); a.go(40000); assert.equal(shows(a).length, 1); // 玩家在和居民聊
  const b = lived({ start: passAt(9, slotOf(DAY)) + 60000 }); b.go(26000); assert.equal(shows(b).length, 1); b.tap(); await new Promise(r => setTimeout(r, 250)); b.opened[0].stay(300000); b.go(290000); assert.equal(b.talks.length, 1); b.opened[0].done(); b.go(8000); const gone = b.now(); assert.equal(b.guest(), undefined); b.go(GREET.every[0] - 12000); assert.equal(b.talks.length, 1); b.go(60000); assert.equal(b.talks[1]?.[0], '居民', `${gone}`); // 玩家在和路過的聊
});
void test('有居民的城：停下來不站在別人身上', () => {
  for (let n = 0; n < 6; n++) { const w = town({ start: passAt(9, slotOf(DAY) + n) + 60000 }); let id = 500; for (let x = 98; x <= 102; x++) for (let y = 98; y <= 102; y++) if ((x + y) % 2 && !(x === 100 && y === 100)) w.map.set(++id, entity(id, x, y, 6, 45)); w.run(27000); const g = w.guest(); assert.ok(g); const [a, b] = g.position.map(Math.round); assert.ok(![...w.map.values()].some(e => e !== g && e.position[0] === a && e.position[1] === b), `${a},${b}`); }
});
void test('★橫幅與聊天的人像整張露出、全身實心（使用者 12/25）：直放站在框上，框最多蓋掉最底下 5%；橫放站在畫面最左、框在右邊、小地圖先讓開；開鍵盤踩著鍵盤；名牌在人像右邊', () => {
  const css = read('hero-card.css').replace(/\/\*[\s\S]*?\*\//g, ''), rules = [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(m => [m[1].trim(), m[2]]), mine = rules.filter(([s]) => /hc-(row|chat)|hc-low|hc-face\.hc-face/.test(s));
  const dips = mine.flatMap(([, b]) => [...b.matchAll(/--hc-dip:\s*([^;]+)/g)].map(m => m[1].trim())), dip = Number(/^calc\(var\(--hc-tall\) \* ([\d.]+)\)$/.exec(dips[0])?.[1]);
  assert.equal(dips.length, 1, '每一種模樣共用同一個比例'); assert.ok(dip > 0 && dip * 1.5 <= 0.05, '人像底下比平均寬，面積最多是高度比例的 1.5 倍'); // 十五位各九張實際量過，見 tools/exposed.py
  const at = mine.filter(([s, b]) => /\.hc-face$/.test(s) && /bottom|top/.test(b)); assert.deepEqual(at.map(([, b]) => /bottom:\s*([^;]+)/.exec(b)?.[1].trim()), ['calc(100% - var(--hc-dip))', '0', 'calc(-1 * var(--hc-lift))'], '站在框上緣；開鍵盤踩著鍵盤；橫放踩著畫面下緣');
  assert.match(css, /--hc-lift: max\(12px, calc\(env\(safe-area-inset-bottom\) - var\(--kb, 0px\) - 4px\)\);[^}]*bottom: calc\(var\(--kb, 0px\) \+ var\(--hc-lift\)\)/, '橫放的時間線不進 iPhone 底部橫條那一帶');
  for (const [s, b] of mine) if (s.includes('hc-face')) assert.doesNotMatch(b, /clip-path|mask|filter|overflow/, `${s} 不裁、不淡化人像`);
  assert.match(css, /\.hc-row > b, \.hc-chat \.odin-chat > header b \{[^}]*left: calc\(var\(--hc-w\) - 1px\)/, '名牌緊貼人像右緣'); const wide = css.slice(css.indexOf('container-type: size'));
  assert.match(wide, /--hc-h: min\(86cqh [^;]*\(50cqw - 24cqh\) \/ var\(--hc-r, 0\.9\)\)/, '橫放高約八成六，放不下就等比縮小，不碰到正中的人'); assert.match(wide, /\.hc-chat \.hc-plate, [^{]*\{ left: var\(--hc-x\)/); assert.match(wide, /:is\(\.odin-minimap, #chatDockToggle\) \{ visibility: hidden/, '只是看不見：收起狀態是使用者的');
  const chat = read('odin-npc-chat.mjs'); assert.match(css, /\.hc-chat \.odin-chat-log \{[^}]*min-height: 44px; max-height: 78px/); assert.match(chat, /ROWS = 78, LINE = 44/); assert.match(css, /\.odin-chat-log\[data-more='1'\] \{[^}]*mask: linear-gradient/);
  const card = read('hero-card.mjs'); assert.match(card, /face = window_\('bust'\)/); assert.match(card, /size !== 'bust'\) throw error; return load\(src\(id, mood\)\)/, '沒有半身圖的人退回小張');
});
