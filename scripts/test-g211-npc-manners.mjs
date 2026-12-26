// G8L-211 NPC 要識相（使用者 12/26）：聽得懂不想聊、講一句就走；叉叉、沒回應、走開各怎麼收；冷卻；少數幾位會纏一小段
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wantsOut } from '../ops/ro-stack/npc-backup.mjs';

export const OUT = { // 真的會這樣打的說法
  no: ['我不想聊了', '不想聊', '不想聊天', '我現在不想說話', '不聊了', '我不聊了啦', '不要再聊了', '我不想跟你聊', '不想跟你說話', '不想理你', '懶得理你', '沒心情聊天', '沒空聊天', '我沒空', '現在很忙', '沒興趣', '我沒興趣啦', '不要', '不用了', '不用了謝謝', '不了謝謝', '算了', '算了不聊了', '讓我靜一靜', '我想一個人靜一靜', '我想自己待著', '抱歉沒空', '今天就聊到這', '到此為止', '夠了', '今天不想聊天', '不想再聊下去了', '先不聊了', '先到這裡', '我趕時間', '抱歉我在趕時間', '你去找別人聊吧', '你好囉嗦', '跟你講話很沒意思', '我不需要人陪', '可不可以給我一點空間', '不要一直找我啦', '欸我真的在忙', '你怎麼還在這裡', '饒了我吧', '我們沒什麼好說的', '我不想認識新朋友', '你可以安靜一下嗎', '先讓我專心打怪', '改天再聊', '你可以去跟旁邊那位聊啊', '你真的很盧', '拜託不要跟過來'],
  mad: ['走開', '走開啦', '滾', '滾開', '滾啦', '別煩我', '不要煩我', '不要一直煩我', '你很煩', '你好煩喔', '妳真的很煩欸', '煩死了你', '閉嘴', '不要吵', '別吵我', '不要跟著我', '別再跟著我了', '離我遠一點', '不要理我', '別理我', '討厭你', '你很討厭', '你走吧', '你可以走了', '快走', '受不了你', '你好吵', '幹嘛一直纏著我', '不要一直跟著我', '神經病', '白痴', '去死'],
  bye: ['掰掰', '再見', '拜拜囉', '我先走了', '我要去睡了', '先這樣', '下次再聊', '我該走了', '我先去忙囉', 'bye'] };
export const STAY = ['不要停', '不要停下來', '不要走', '別走', '你不要走啦', '別走嘛', '我不想睡', '不想上班', '我不想工作', '不想回家', '不想聊工作', '不想聊這個', '我不想說我家的事', '不要跟我客氣', '別跟我客氣', '你不想聊嗎', '你是不是不想聊了', '你不想理我嗎', '你會不會覺得我很煩', '我很煩嗎', '今天好煩', '好煩喔', '工作好煩', '老闆很煩', '同事一直煩我', '老闆叫我滾', '有人叫我走開', '他叫我閉嘴', '我叫波利走開牠不走', '不要嗎', '不要吧那很貴', '不要買那把武器', '不要下雨', '不用上班真好', '不想打怪', '對釣魚沒興趣', '你討厭什麼', '你討厭我嗎', '你最討厭誰', '怎麼走', '去普隆德拉怎麼走', '要不要一起走', '走吧我們去打怪', '你要走了嗎', '停不下來', '不夠', '不好', '不知道', '沒有', '我不開心', '我好難過', '今天被罵了', '不會', '你睡不著嗎', '這個不要錢嗎', '好吵的蟲', '我怕打擾你', '我沒空吃飯', '你忙嗎', '你很忙嗎', '我不敢跟他說話', '沒人想跟我說話', '不能跟你說話我會無聊', '滾動條在哪', '晚安是什麼意思', '晚安', '我該走哪條路？', '你昨天說再見的時候好帥', '不要忘記我', '不要難過', '你不要生氣', '我有病嗎', '這把刀是垃圾嗎', '有隻波利一直跟著我', '走到這裡好累', '你可以一直跟著我嗎', '我是不是話很多', '我想跟你說話', '我們去找別人玩', '波利好囉嗦', '你今天在忙嗎', '你在忙什麼', '我有事想問你', '跟你講話好開心', '你一個人待著不無聊嗎', '你去過那邊嗎', '你平常跟別人聊什麼', '我很想聊天', '你喜歡安靜嗎', '你跟其他人熟嗎'];

test('★聽得懂不想聊：真的拒絕 85 句以上都抓得到，很像但不是的 80 句以上都不誤判', () => {
  const miss = Object.entries(OUT).flatMap(([want, L]) => L.filter(s => wantsOut(s) !== want).map(s => `${s} → ${wantsOut(s) || '沒抓到'}（該是 ${want}）`)), wrong = STAY.filter(s => wantsOut(s)).map(s => `${s} → ${wantsOut(s)}`);
  assert.deepEqual({ miss, wrong }, { miss: [], wrong: [] }); assert.ok(Object.values(OUT).flat().length >= 85 && STAY.length >= 80);
  assert.equal(wantsOut('不要', '要不要吃麵包？'), ''); assert.equal(wantsOut('不要', '今天天氣真好。'), 'no'); assert.equal(wantsOut('我不想聊了', '要不要吃麵包？'), 'no'); // 他剛問了問題：單單「不要」是在回答
});

// ---- 手機端：居民、橫幅、聊天窗、冷卻 ----
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGuard, createNpcChat, parseReply } from '../ops/ro-stack/npc-chat.mjs';
import { traditional } from '../ops/ro-stack/zh-tw.mjs';
import { MANNERS, createManners } from '../ops/ro-stack/dashboard/odin-manners.mjs';
import { GREET, createGreeter } from '../ops/ro-stack/dashboard/odin-town-greet.mjs';
import LINES from '../ops/ro-stack/dashboard/odin-greet-lines.mjs';

const NAGS = [['喂', '你怎麼不理我', '我走囉', '台階']], FRAME = 50, dist = (p, h) => Math.max(Math.abs(p.x - h[0]), Math.abs(p.y - h[1]));
function town({ clingy = [], ids = [19009, 19005, 19000, 19007], store = new Map() } = {}) {
  let t = 0, seed = 7; const log = [], w = { hero: [100, 100], allowed: true, open: false, shoo: false, low: false, log, store, off: 0, t: () => t }, roll = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const actors = ids.map((id, k) => ({ p: { c: { id } }, x: 100 + [8, -8, 0, 0][k], y: 100 + [0, 0, 8, -8][k], guest: null }));
  const manners = createManners({ charId: () => 9, clock: () => Date.UTC(2026, 11, 26, 2) + t, store: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }, lines: id => (clingy.includes(id) ? NAGS : null), roll });
  const g = createGreeter({ lines: LINES, polite: manners, allowed: () => w.allowed, walkable: () => true, now: () => t, roll, bar: { open: () => { w.open = true; }, close: () => { w.open = w.shoo = false; return w.low; }, shoo: on => { w.shoo = on; } },
    people: r => actors.map(q => ({ q, x: q.x, y: q.y, d: dist(q, w.hero) })).filter(p => p.d <= r), busy: () => [], next: (q, after) => (w.far ? null : { x: q.x, y: q.y, d: 4, t: after + 9000 }), edge: () => w.edge ?? [], toward: () => w.aim ?? null, off: () => { w.off++; }, hero: () => w.hero,
    emo: (q, id) => log.push(['emo', t, id]), say: (q, text) => log.push(['say', t, text]), show: () => true });
  const guest = () => actors.find(v => v.guest), run = (ms, each) => { for (const end = t + ms; t < end; t += FRAME) { g.frame(); const q = guest(); w.pos = q ? { ...g.pose(q.guest, {}), id: q.p.c.id } : null; each?.(w.pos, t); } };
  const until = (name, most = 3e6) => { for (const end = t + most; t < end && g.diagnostics().name !== name;) run(FRAME); assert.equal(g.diagnostics().name, name); };
  g.enter(); return Object.assign(w, { g, run, until, manners, name: () => g.diagnostics().name, said: from => log.filter(r => r[0] === 'say' && r[1] >= from).map(r => r[2]) });
}
const BYE = id => LINES[id].bye;

test('★按叉叉：橫幅當下收掉、說一句短的就轉身；今天他不再來；別人至少隔 10 分鐘', () => {
  const s = town(); s.until('wait'); const who = s.pos.id, t0 = s.t(); s.g.dismiss(true); assert.equal(s.open, false); assert.ok(BYE(who).includes(s.said(t0)[0])); s.run(1600); assert.ok(['seek', 'home'].includes(s.name())); assert.equal(s.said(t0).length, 1);
  s.g.leave(); s.g.enter(); s.until('wait'); assert.ok(s.t() - t0 >= MANNERS.apart); assert.notEqual(s.pos.id, who); // 重新進城也一樣
  const met = new Set(); for (let n = 0; n < 12; n++) { s.g.answer(1); s.g.leave(); s.g.enter(); s.until('wait'); met.add(s.pos.id); } assert.ok(met.size >= 2 && !met.has(who));
});
test('★沒回應：12～15 秒，或走開約 10 格，先到就收；沒走遠就不追；10 分鐘後才可能再有人來，他本人還可以再來', () => {
  for (const walk of [false, true]) {
    const s = town(); s.until('wait'); const t0 = s.t(), who = s.pos.id; if (walk) s.hero = [100, 113]; s.until('bye'); const took = s.t() - t0; if (walk) assert.ok(took <= 200); else assert.ok(took >= 12000 && took <= 15000); assert.equal(s.open, false); assert.equal(s.manners.may(who), true); assert.equal(s.manners.calm(), false);
    s.g.leave(); s.g.enter(); s.until('wait'); assert.ok(s.t() - t0 >= MANNERS.apart);
  }
});
test('★聊天裡說不想聊：窗收掉就直接走、不再補一句；正常聊完、道別照原本的間隔', () => {
  for (const [why, refused] of [['no', true], ['mad', true], ['idle', false], ['end', null], ['bye', null]]) {
    const s = town(); s.until('wait'); s.g.hold(60000); s.run(5000); const who = s.pos.id, t0 = s.t(); s.g.part(why, false); s.run(FRAME); assert.ok(['seek', 'home'].includes(s.name()), why); assert.deepEqual(s.said(t0), []); assert.equal(s.manners.may(who), refused !== true, why); assert.equal(s.manners.calm(), refused === null, why); s.run(40000); assert.equal(s.pos, null, `${why}：走回去交還`);
  }
});
test('★死纏爛打：跟一小段、幾句遞進、走走停停，25～40 秒自己找台階下；只有頭上的話；同一位一天一次、全部一天兩次', () => {
  const all = [19009, 19005, 19000, 19007], s = town({ clingy: all }); let clung = 0; const who = [];
  for (let n = 0; n < 4; n++) {
    s.until('wait'); const id = s.pos.id, t0 = s.t(); s.g.dismiss(true); if (s.name() !== 'cling') { s.run(1000); s.g.leave(); s.g.enter(); continue; } clung++; who.push(id); assert.equal(s.open, false); assert.equal(s.shoo, true); let still = 0, moved = 0, edge = 0, was = null; const faces = new Set();
    s.run(1e5, (p, t) => { if (s.name() !== 'cling' || !p) return; s.hero = [100 + Math.min(6, Math.floor((t - t0) / 1500)), 100]; if (t - t0 > 14000 && Math.abs(p.x - s.hero[0]) > 1.05) edge++; assert.equal(s.open, false, '不跳橫幅'); if (was) { const step = Math.hypot(p.x - was[0], p.y - was[1]); assert.ok(step < 0.5, '不瞬移'); if (step > 0.01) moved++; else still++; } was = [p.x, p.y]; if (!p.go && Math.abs(p.x - was[0]) < 0.01 && s.name() === 'cling') faces.add(p.d); });
    const L = s.log.filter(r => r[0] === 'say' && r[1] >= t0), took = L.at(-1)[1] + GREET.bye - t0; assert.deepEqual(L.map(r => r[2]), NAGS[0]); assert.ok(took >= 25000 && took <= 40000, `${took}`); assert.ok(moved > 20 && still > 100, `走 ${moved} 停 ${still}`); assert.ok(faces.size >= 2, '有一段看別的地方裝沒事'); assert.ok(edge < 40, `話被切掉 ${edge} 格`); assert.equal(s.shoo, false); assert.equal(s.pos, null); s.hero = [100, 100]; s.g.leave(); s.g.enter();
  }
  assert.equal(clung, 2); assert.equal(new Set(who).size, 2);
});
test('★纏人的底線：第二次按叉叉、開選單或去掛機馬上走；生氣、難過根本不纏；走太遠就放棄', () => {
  const go = (act, low = false, why = 'x') => { const s = town({ clingy: [19009, 19005, 19000, 19007] }); s.until('wait'); if (why !== 'x') { s.g.hold(60000); s.low = low; s.g.part(why, low); } else { s.low = low; s.g.dismiss(true); } act?.(s); return s; };
  const a = go(s => { s.run(5000); assert.equal(s.name(), 'cling'); s.g.dismiss(true); }); assert.equal(a.shoo, false); const n = a.log.length; a.run(3000); assert.ok(['seek', 'home'].includes(a.name())); assert.equal(a.log.length, n);
  const b = go(s => { s.run(5000); s.allowed = false; s.run(FRAME * 2); }); assert.ok(['seek', 'home'].includes(b.name())); assert.equal(b.shoo, false);
  assert.notEqual(go(null, false, 'mad').name(), 'cling'); assert.notEqual(go(null, true, 'no').name(), 'cling'); assert.notEqual(go(null, true).name(), 'cling'); assert.equal(go(null, false, 'no').name(), 'cling'); assert.equal(go(null, false, 'idle').name(), 'cling');
  const c = go(s => { s.run(3000); s.hero = [100, 130]; s.run(FRAME * 2); }); assert.equal(c.name(), 'bye'); assert.equal(c.said(0).at(-1), '台階'); const d = go(s => { s.run(3000); s.g.dismiss(); }); assert.equal(d.name(), 'cling', '點旁邊不算叉叉');
});
test('★離開時往他接下來要去的地方走；不知道就照舊挑近的', () => {
  const end = aim => { const s = town({ ids: [19009] }); s.edge = [[112, 100], [100, 112], [100, 88], [88, 100]]; s.far = true; s.aim = aim; s.until('wait'); s.g.dismiss(true); let last = null; s.run(20000, p => { if (p) last = [Math.round(p.x), Math.round(p.y)]; }); assert.equal(s.off, 1); return last; };
  assert.deepEqual(end(null), [112, 100]); assert.deepEqual(end([100, 60]), [100, 88]);
});
test('冷卻記在手機：重新整理還在、台灣換日歸零、每個角色分開、時鐘往回調不會卡住', () => {
  let t = Date.UTC(2026, 11, 26, 15, 55), id = 1; const m = new Map(), store = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }, make = () => createManners({ charId: () => id, store, clock: () => t, lines: () => NAGS }), a = make();
  a.refused(19000); assert.ok(a.cling(5)); const b = make(); assert.equal(b.may('19000'), false); assert.equal(b.calm(), false); assert.equal(b.cling(5), null); assert.ok(b.cling(6)); assert.equal(b.cling(7), null); id = 2; assert.equal(b.may(19000), true); assert.equal(b.calm(), true); id = 1; t -= 864e5; assert.equal(make().calm(), true); t += 864e5 + 6 * 60000; assert.equal(b.may(19000), true, '過了台灣的半夜'); assert.equal(b.calm(), false); t += 5 * 60000; assert.equal(b.calm(), true);
  m.set('g8l-npc-manners-3', '壞掉'); id = 3; assert.equal(make().may(1), true); const bad = createManners({ charId: () => 1, store: { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } } }); bad.refused(1); assert.equal(bad.may(1), false);
});

// ---- 伺服器 ----
const people = JSON.parse(readFileSync(new URL('../ops/ro-stack/npc-chat-people.json', import.meta.url), 'utf8')), me = { accountId: 7, characterId: 70 }, P = people.find(p => p.id === 19000);
const RULES = { v: 1, female: 'F', male: 'M', moreFemale: 'f', moreMale: 'm', toneFemale: 'tf', toneMale: 'tm', swear: ['靠北'], bad: [], re: { crisis: '不想活', internal: '金鑰', ident: '是不是真人', math: '\\d\\+\\d', task: '寫程式', link: 'https?:', social: '加我', socialShort: '(^|\\s)ig:', domain: '[a-z]+\\.com' } };
async function server(answer, { clingy } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'npc-')), sent = [], w = { calls: 0, asked: '' }; writeFileSync(join(dir, 'rules.json'), JSON.stringify(RULES)); writeFileSync(join(dir, 'config.json'), '{"enabled":true}'); if (clingy) writeFileSync(join(dir, 'clingy.json'), clingy);
  const chat = await createNpcChat({ dir, people, key: 'k', roll: () => 0, warn() {}, send: (_a, d) => sent.push(d), fetch: async (_u, init) => { w.calls++; w.asked = JSON.parse(init.body).messages[1].content; const v = answer(w.calls); return v ? { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(v) } }], usage: {} }) } : { ok: false, status: 500 }; } });
  const post = async body => { const r = await chat.handle(me, { headers: { 'content-type': 'application/json' }, resume() {} }, { requestBody: async () => ({ commandId: randomUUID(), ...body }) }); for (let k = 0; k < 6; k++) await new Promise(setImmediate); await chat.saved(); return [r, sent.at(-1)]; };
  return Object.assign(w, { chat, post, say: async text => (await post({ op: 'say', text }))[1], open: () => post({ op: 'open', npc: 19000 }), end: () => rmSync(dir, { recursive: true, force: true }) });
}
test('★聊天裡拒絕：同一次回話就道別、結束；之後不能再說；不多叫一次模型；叫不到模型也走', async () => {
  for (const [text, why] of [['我不想聊了', 'no'], ['別煩我', 'mad'], ['掰掰', 'bye']]) { const w = await server(() => ({ reply: '好，那我去找波里斯。', mood: 'calm' })); await w.open(); const n = w.calls, r = await w.say(text); assert.deepEqual([r.end, r.leave], [true, why], text); assert.ok(w.calls - n <= 1); if (w.calls > n) { assert.match(w.asked, /識相一點/); assert.doesNotMatch(w.asked, /"leave"/); } assert.equal((await w.post({ op: 'say', text: '還在嗎' }))[0].status, 409); w.end(); }
  const m = await server(() => ({ reply: '好啦，不吵你。', mood: 'calm', leave: 'no' })); await m.open(); const n = m.calls, r = await m.say('今天的風有點大，我想先休息了'); assert.deepEqual([r.text, r.end, r.leave, m.calls - n], ['好啦，不吵你。', true, 'no', 1]); m.end();
  const d = await server(() => null); await d.open(); const x = await d.say('我不想聊了'); assert.deepEqual([x.end, x.leave], [true, 'no']); assert.ok(P.bye.includes(x.text)); d.end();
});
test('★不誤趕：模型沒標、標了怪東西、平常的話都繼續聊；對他罵髒話才走，隨口一句不走；難過時標記不算、帶 low 不鬧他', async () => {
  let leave = ''; const w = await server(() => ({ reply: '嗯，坐一下。', mood: 'calm', leave })); await w.open(); assert.match(w.asked, /先開口/); for (const v of ['', 'yes', 1, null]) { leave = v; const r = await w.say('我不想上班'); assert.equal(r.end, undefined); assert.equal(r.leave, undefined); } assert.match(w.asked, /"leave"/);
  assert.equal((await w.say('靠北好累')).end, undefined); leave = 'no'; const sad = await w.say('我被罵了好難過'); assert.equal(sad.low, true); w.end();
  const v = await server(() => ({ reply: '嗯。', mood: 'calm', leave: 'no' })); await v.open(); const c = await v.say('我不想活了'); assert.deepEqual([c.end, c.low], [undefined, true]); const after = await v.say('你在說什麼呢'); assert.equal(after.end, undefined, '說過很難過的話：不因為模型標了就走'); assert.equal((await v.say('我不想聊了')).end, true); v.end();
  const y = await server(() => ({ reply: '嗯。', mood: 'calm' })); await y.open(); const r = await y.say('靠北你'); assert.deepEqual([r.text, r.leave, r.end], [P.say.blocked[0], 'mad', true]); y.end();
  assert.equal(parseReply('{"reply":"好","leave":"no"}').leave, 'no'); assert.equal(parseReply('{"reply":"好","leave":true}').leave, undefined);
});
test('★愛纏人的名單：私有檔帶來；沒有檔、壞檔、沒有這個人都不會出錯', async () => {
  const cling = async clingy => { const w = await server(() => null, { clingy }), c = w.chat.capability().cling; w.end(); return c; }; assert.deepEqual(await cling(JSON.stringify({ v: 1, people: { 19000: NAGS, 5: NAGS } })), { 19000: NAGS }); assert.deepEqual(await cling(), {}); assert.deepEqual(await cling('{'), {});
});
const REAL = process.env.NPC_CHAT_CLINGY ?? '';
test('真的名單檔：4～5 位、每次 3～5 句、短、繁體、過得了檢查；每人每組都不同', { skip: existsSync(REAL) ? false : '這台沒有私有名單' }, () => {
  const c = JSON.parse(readFileSync(REAL, 'utf8')), ids = Object.keys(c.people), g = createGuard(JSON.parse(readFileSync(process.env.NPC_CHAT_RULES, 'utf8'))), all = Object.values(c.people).flat(2); assert.ok(ids.length >= 4 && ids.length <= 5); assert.equal(new Set(all).size, all.length);
  for (const id of ids) { assert.ok(people.some(p => String(p.id) === id) && LINES[id], id); for (const L of c.people[id]) assert.ok(L.length >= 3 && L.length <= 5); } for (const s of all) { assert.ok([...s].length <= 18, s); assert.equal(g.answer(s), '', s); assert.equal(traditional(s), s); }
});
