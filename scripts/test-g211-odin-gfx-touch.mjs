// G8L-211 雨、沙、雪碰得到人（odin-gfx-touch.mjs、odin-gfx-prints.mjs、odin-ground-kinds.mjs；使用者 12/24）。
// - 名單、腳步、腳印、命中：純邏輯用假的場上人物驗（期望值照使用者的話與原廠數字，寫在每一條）。
// - 關掉（?touch=old）＝畫面每一個 GL 指令和沒有這項功能時一樣；沒有東西要畫就一個指令都不送。
// - 著色器在真的 WebGL2（無頭 Chromium）畫：編得過、腳印只暗在鞋印裡、迎光那側亮、水花落在頭上不浮空。
import assert from 'node:assert/strict';
import test from 'node:test';
import { CROWN_LIFE, LOOK, MAX, PART, TOUCH_FS, TOUCH_VS } from '../ops/ro-stack/dashboard/odin-gfx-touch-glsl.mjs';
import { TOUCH, createTouch, crownChance, frameOf, installTouch, outline, soleOf, touchChoice, wading } from '../ops/ro-stack/dashboard/odin-gfx-touch.mjs';
import { KIND, PRINTS, createPrints, lampOf } from '../ops/ro-stack/dashboard/odin-gfx-prints.mjs';
import { groundKinds, kindOf } from '../ops/ro-stack/dashboard/odin-ground-kinds.mjs';
import { areaIds, areaOf } from '../ops/ro-stack/dashboard/odin-skill-areas.mjs';
import { fakeGl, gfxCallLog } from './lib/odin-gfx-test-rig.mjs';
import { installGfx } from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import { injectSpriteBatch } from '../ops/ro-stack/dashboard/odin-gfx-glsl.mjs';
import spriteFs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.fs.raw.js';
import spriteVs from '../ops/ro-stack/dashboard/vendor/rbl/Renderer/SpriteBatch.vs.raw.js';

const ACTION = { IDLE: 0, WALK: 1, SIT: 2, DIE: 8 };
const box = (half = 0.5, low = -0.2, top = 1.8) => ({ lo: -half, hi: half, low, top, edge: Float32Array.from({ length: 40 }, (_, i) => (i % 2 ? top - 0.6 * Math.abs(i / 20 - 1) : -half + half * i / 20)) }); // outline 回的那一份：左緣、右緣、下緣、最高、一行一點的上緣（中間高、兩肩低）
let ids = 100; const someone = (x, z, more = {}) => ({ GID: ++ids, objecttype: 5, action: 0, ACTION, job: 1002, position: [x, z, 0], direction: 4, files: { body: { act: 'data/sprite/mob/wolf.act', spr: 'data/sprite/mob/wolf.spr' } }, walk: { total: 0 }, headDir: 0, animation: { tick: 0, frame: 0, repeat: true, play: true }, ...more });
// 場上：第一個是主角。soil：踩到什麼；wet：下雨；out：不在畫面裡的人；area(技能) 大範圍技能；marks：蓋了什麼、strips：拖痕、blasts：大招
function world(list, { soil = LOOK.sand, wet = false, out = new Set(), shape = () => box(), pool = 0, area = () => null } = {}) {
  const marks = [], strips = [], blasts = []; let clock = 0; const w = { each: fn => { for (const e of list) fn(e); }, hero: () => list[0], get: id => list.find(e => e.GID === id) ?? null, body: shape, edge: shape, light: () => 0, look: typeof soil === 'function' ? soil : () => soil, wet: () => wet, pool: () => pool, stamp: (...a) => marks.push(a), strip: (...a) => strips.push(a), blast: (...a) => blasts.push(a), clock: () => (clock += 0.01), area,
    seen: (x, up, z) => { assert.ok([x, up, z].every(Number.isFinite), 'the list is asked about real positions'); return !list.some(e => out.has(e) && Math.abs(e.position[0] + 0.5 - x) < 1e-6 && Math.abs(e.position[1] + 0.5 - z) < 1e-6); } };
  const logic = createTouch(w), run = (from, ms, each = () => {}, dt = 1000 / 60) => { let t = from; for (; t < from + ms; t += dt) { each(t); logic.step(t, dt / 1000, wet ? 1 : 0); } return t; };
  return { logic, marks, strips, blasts, run };
}
const rows = (sheet, width) => Array.from({ length: sheet.n }, (_, i) => Array.from(sheet.a.subarray(i * width * 4, (i + 1) * width * 4)));
const near = (a, b, d, say) => assert.ok(Math.abs(a - b) <= d, `${say}: ${a} vs ${b}`);

void test('touch: 預設開；?touch=old 關、?touch=new 開回來，記在這支手機；不給存（無痕）時只照網址', () => {
  const kept = new Map(), store = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  assert.equal(touchChoice('', store), true); assert.equal(touchChoice('?touch=1', store), true); assert.equal(kept.size, 0);
  assert.equal(touchChoice('?a=1&touch=old', store), false); assert.equal(touchChoice('', store), false, 'the off switch is remembered');
  assert.equal(touchChoice('?touch=new', store), true); assert.equal(touchChoice('', store), true, 'and so is turning it back on');
  const sealed = { getItem() { throw new Error('private'); }, setItem() { throw new Error('private'); } };
  assert.equal(touchChoice('?touch=old', sealed), false); assert.equal(touchChoice('', sealed), true);
});

void test('touch: 輪廓——每一點都真的在圖的上緣（照圖逐點對）；鏡像、掛在身上的頭都算；沒有圖＝null', () => {
  const picture = (w, h, on) => { const data = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y)) data[y * w + x] = 1; return { type: 0, width: w, height: h, data }; };
  const act = (layers, pos) => ({ actions: Array(8).fill({ delay: 100, animations: [{ layers, pos: pos ? [pos] : [] }] }) }), layer = more => ({ index: 0, spr_type: 0, scale: [1, 1], color: [1, 1, 1, 1], pos: [0, 0], is_mirror: false, ...more });
  // 70×70 的圖，原點在正中。左高右低的一座山：第 x 行從 10＋x／2 開始是人
  const hill = (x, y) => x >= 5 && x < 65 && y >= 10 + Math.floor(x / 2) && y < 60, body = { spr: { frames: [picture(70, 70, hill)], old_rgba_index: 1 }, act: act([layer()]) }, one = outline([body], 0, 0);
  near(one.lo, -30 / 35, 0.02, 'left'); near(one.hi, 30 / 35, 0.02, 'right'); near(one.low, -25 / 35, 0.02, 'bottom'); assert.equal(one.edge.length, 120); // 60 行，一行一點
  for (let i = 0; i < one.edge.length; i += 2) { const x = Math.round(one.edge[i] * 35 + 34.5), y = Math.round(35 - one.edge[i + 1] * 35); assert.ok(hill(x, y) && !hill(x, y - 1), `(${x}, ${y}) is the first pixel of the body in that column`); }
  const flipped = outline([{ ...body, act: act([layer({ is_mirror: true })]) }], 0, 0); near(flipped.edge[1], one.edge.at(-1), 0.001, 'mirrored'); near(flipped.edge.at(-1), one.edge[1], 0.001, 'mirrored');
  const hat = { spr: { frames: [picture(35, 35, () => true)], old_rgba_index: 1 }, act: act([layer()], { x: 0, y: 0 }) }; near(outline([{ ...body, act: act([layer()], { x: 0, y: -70 }) }, hat], 0, 0).top, 2 + 0.5, 0.02, 'the head sits on the body anchor, 70 points up');
  assert.equal(outline([{ spr: { frames: [] }, act: act([layer()]) }], 0, 0), null, 'the picture is not here yet');
});

void test('touch: 腳印的種類——玩家與傭兵鞋印、波利家圓印、鳥是三趾爪、四腳獸是肉墊、貼地爬的（蠍、蛇、蟲）一條拖痕、看不出來的小點；圖離地的（飛的）沒有', () => {
  const mob = (act, b, more) => soleOf(someone(0, 0, { files: { body: { act: `data/sprite/\u00b8\u00f3\u00bd\u00ba\u00c5\u00cd/${act}.act` } }, ...more }), b), kind = (name, b = box(0.9, -0.3, 1.2)) => mob(name, b)?.kind;
  assert.equal(soleOf(someone(0, 0, { objecttype: 0 }), box()).kind, KIND.shoe); assert.equal(soleOf(someone(0, 0, { objecttype: 9 }), box()).kind, KIND.shoe);
  const rows = { round: ['Poring', 'DROPS', 'Poporing', 'MARIN', 'MASTERING', 'METALING', 'ANGELING', 'Poring_'], claw: ['Pecopeco', 'GRAND_PECO', 'Picky', 'Picky_'], paw: ['DESERT_WOLF_B', 'DESERT_WOLF', 'Wolf', 'SPRING_RABBIT', 'Lunatic', 'SASQUATCH', 'GARM_BABY'], shoe: ['Ork_warrior', 'KOBOLD_1', 'Zombie', 'GOBLIN_1'], crawl: ['Scorpion', 'SNAKE', 'SIDE_WINDER', 'CENTIPEDE', 'HODE', 'Fabre', 'Thief_bug'], dots: ['ANDRE', 'PECO_EGG', 'CRAB', 'THIEF_BUG_EGG', 'nobody_knows'] };
  for (const [want, names] of Object.entries(rows)) for (const name of names) assert.equal(kind(name), KIND[want], `${name} → ${want}`);
  // 原廠圖量到的下緣（格）：黃蜂 0.64、蒼蠅 1.06、禿鷹 0.42、幽靈波利 0.47、低語 0.27 → 都在飛
  for (const [name, low] of [['Hornet', 0.64], ['Chocho', 1.06], ['Condor', 0.42], ['GHOSTRING', 0.47], ['WHISPER', 0.27]]) assert.equal(mob(name, box(0.5, low, 2)), null, name);
  assert.ok(mob('PHREEONI', box(2)).size > mob('ANDRE', box(0.5)).size && mob('EDDGA', box(2)).side > mob('Lunatic', box(0.5)).side);
});

void test('touch: 名單最多 24 人，主角永遠第一、正在打的第二；60 隻和 24 隻一樣多；鏡頭外沒畫的、隱形的、屍體不進名單', () => {
  const crowd = Array.from({ length: 60 }, (_, i) => someone(10 + (i % 10), 10 + Math.floor(i / 10))), me = someone(12, 12, { objecttype: 0, targetGID: crowd[47].GID });
  const { logic, run } = world([me, ...crowd]); run(0, 600);
  assert.equal(logic.people.length, MAX.people); assert.equal(logic.people[0].e, me); assert.equal(logic.people[1].e, crowd[47], 'the one being fought');
  // 鏡頭外的人：g211-fps-actors 之後不畫、外框是 NaN。名單照位置自己算，不讀外框
  const away = someone(200, 200, { boundingRect: { x1: NaN, x2: NaN, y1: NaN, y2: NaN } }), beside = someone(13, 12, { boundingRect: { x1: NaN, x2: NaN, y1: NaN, y2: NaN } }), ghost = someone(11, 12, { hideEntity: true }), corpse = someone(12, 13, { action: ACTION.DIE }), clear = someone(12, 11, { effectColor: [1, 1, 1, 0] }), trap = someone(13, 13, { job: 45 });
  const small = world([me, away, beside, ghost, corpse, clear, trap], { out: new Set([away]) }); small.run(0, 600);
  assert.deepEqual(small.logic.people.map(p => p.e), [me, beside]);
  assert.ok(small.logic.at.subarray(0, 8).every(Number.isFinite), 'nothing sent to the graphics card is NaN');
});

const walk = (e, dx, dz, cells, speed = 6.67) => { const from = [...e.position]; let gone = 0; return () => { gone = Math.min(cells, gone + speed / 60); e.position[0] = from[0] + dx * gone; e.position[1] = from[1] + dz * gone; }; };
void test('腳印: 走路一步一個、左右交錯、朝走的方向、隔 1.18 格（原廠動畫 8 張走 4.7 格的四分之一）；蓋下去就留在原地，不跟著人', () => {
  const me = someone(10, 10, { objecttype: 0 }), { marks, run } = world([me]); run(0, 400); run(400, 3000, walk(me, 1, 0, 12));
  assert.equal(marks.length, Math.floor(12 / TOUCH.pace)); assert.ok(marks.every(m => m[0] === KIND.shoe));
  marks.forEach(([, x, z, fx, fz, , , side], i) => { near(x, 10.5 + TOUCH.pace * (i + 1), 1e-3, `print ${i} along the way`); near(Math.abs(z - 10.5), TOUCH.side, 1e-3, `print ${i} to one side`); assert.equal(Math.sign(z - 10.5), side); assert.ok(fx > 0.98 && Math.abs(fz) < 0.15, 'toes forward'); if (i) assert.equal(side, -marks[i - 1][7], 'left, right, left'); });
  // 掉格（一秒 12 格畫面）時落點一樣
  const slow = someone(10, 10, { objecttype: 0 }), lag = world([slow]); lag.run(0, 400); lag.run(400, 3000, walk(slow, 1, 0, 12, 6.67 * 5), 5000 / 60); assert.deepEqual(lag.marks.map(m => Math.round(m[1] * 100)), marks.map(m => Math.round(m[1] * 100)));
});

void test('腳印: 只在沙地、雪地；水裡、草地、泥土、石板、會飛的、瞬間移動、坐船一樣的大跳都沒有', () => {
  const go = (options, more = {}, dx = 1) => { const me = someone(10, 10, { objecttype: 0, ...more }), w = world([me], options); w.run(0, 400); w.run(400, 2000, walk(me, dx, 0, 8)); return w.marks.length; };
  assert.ok(go({ soil: LOOK.sand }) > 0); assert.ok(go({ soil: LOOK.snow }) > 0); assert.equal(go({ soil: -1 }), 0, 'grass, dirt, stone, water');
  assert.equal(go({ shape: () => box(0.5, 0.6, 2) }, { objecttype: 5 }), 0, 'a flying monster');
  const me = someone(10, 10, { objecttype: 0 }), w = world([me]); w.run(0, 400); me.position[0] += 40; w.run(400, 400); assert.equal(w.marks.length, 0, 'teleport');
});

void test('腳印: 被擊退只留一道短拖痕（不是一整條）；倒地一個淺坑', () => {
  const me = someone(10, 10, { objecttype: 0 }), foes = [someone(12, 10), someone(10, 12), someone(8, 10)], { marks, run } = world([me, ...foes]); let t = run(0, 600);
  foes[0].position[0] += 2; t = run(t, 500); assert.deepEqual(marks.map(m => m[0]), [KIND.drag]); near(marks[0][1], 13.9, 0.2, 'near where it stopped'); marks.length = 0;
  foes[1].isFastMoving = true; t = run(t, 400, walk(foes[1], 0, 1, 2, 20)); assert.deepEqual(marks.map(m => m[0]), [KIND.drag], 'a gliding knock-back is one mark too'); marks.length = 0;
  foes[2].action = ACTION.DIE; run(t, TOUCH.fallMs - 60); assert.equal(marks.length, 0, 'not before the body lands'); run(t + TOUCH.fallMs - 40, 300); assert.deepEqual(marks.map(m => m[0]), [KIND.pit]);
});

void test('拖痕: 貼地爬的（蠍子）留一條連著的淺痕——寬約身體三分之一、段與段共用接頭、轉彎是圓的；瞬移不連線', () => {
  const me = someone(10, 10, { objecttype: 0 }), crab = someone(12, 10, { files: { body: { act: 'x/scorpion.act', spr: 'x/scorpion.spr' } }, walk: { total: 9 } }), { strips, marks, run } = world([me, crab], { shape: () => box(0.94, -0.4, 1.3) }); let t = run(0, 600);
  t = run(t, 1500, walk(crab, 1, 0, 6, 5)); t = run(t, 1500, walk(crab, 0, 1, 6, 5)); assert.equal(marks.length, 0, 'no separate prints'); assert.ok(strips.length > 20, `${strips.length} pieces for 12 cells`);
  strips.forEach(([a, b, ink, legs], i) => { assert.equal(legs, true, 'a scorpion has legs'); assert.ok(ink > 0 && ink <= 1); near(Math.hypot(b.nx, b.nz) * 2, 0.94 * 2 / 3, 0.08, 'a third of the body wide'); if (i) { assert.equal(a, strips[i - 1][1], 'pieces share the joint'); const p = strips[i - 1], turn = Math.abs(Math.atan2(b.z - a.z, b.x - a.x) - Math.atan2(p[1].z - p[0].z, p[1].x - p[0].x)); assert.ok(turn < 0.85, `a turn of ${turn.toFixed(2)}: rounded, not a corner`); } });
  const n = strips.length; crab.position[0] += 30; t = run(t, 300); t = run(t, 1500, walk(crab, 1, 0, 4, 5)); assert.ok(strips.slice(n).every(([a, b]) => Math.hypot(a.x - b.x, a.z - b.z) < 1), 'no line across the map');
  const snake = someone(12, 10, { files: { body: { act: 'x/snake.act', spr: 'x/snake.spr' } }, walk: { total: 9 } }), grass = world([me, snake], { soil: -1 }); grass.run(0, 600); grass.run(600, 1500, walk(snake, 1, 0, 5, 5)); assert.equal(grass.strips.length, 0, 'only on sand and snow');
});

void test('腳印表: 同一塊地重複踩不會越疊越深；滿了蓋掉最舊的；風大填得快；填平就不畫', () => {
  const ink = (p, i) => p.data[i * 54 + 7], p = createPrints(x => x * 0.1);
  p.stamp(KIND.shoe, 5, 5, 1, 0); near(p.data[1], -p.data[0] * 0.1, 1e-5, 'each corner lies on the ground'); p.stamp(KIND.shoe, 5.05, 5, 1, 0); p.stamp(KIND.shoe, 5.1, 5, 1, 0); p.stamp(KIND.shoe, 6.2, 5, 1, 0);
  assert.equal(ink(p, 2), 1); assert.equal(ink(p, 3), 1); near(ink(p, 1), PRINTS.worn, 1e-6, 'the one just under'); near(ink(p, 0), PRINTS.worn ** 2, 1e-6, 'two prints down'); assert.ok(ink(p, 0) + ink(p, 1) + ink(p, 2) < 1.6, 'three steps on one spot stay lighter than two prints');
  assert.deepEqual(p.live(), [[0, 4]]); assert.deepEqual(p.take(), [[0, 4]]); assert.deepEqual(p.take(), [], 'nothing new, nothing sent'); p.step(PRINTS.life - 1, 0); assert.deepEqual(p.live(), [[0, 4]]); p.step(1.1, 0); assert.deepEqual(p.live(), [], 'filled in');
  const windy = createPrints(() => 0); windy.stamp(KIND.shoe, 0, 0, 1, 0); windy.step(PRINTS.life * 0.6, 1); assert.deepEqual(windy.live(), [], 'a gust fills it sooner');
  const full = createPrints(() => 0); for (let i = 0; i < PRINTS.max + 5; i++) full.stamp(KIND.shoe, i * 2, 0, 1, 0); assert.deepEqual(full.live(), [[5, PRINTS.max - 5], [0, 5]]); near(full.data[4 * 54], (PRINTS.max + 4) * 2, 1, 'the oldest slot was reused'); assert.ok(full.take().length <= 8, 'a few uploads at most');
});

void test('大招: 範圍裡的腳印抹平、外面的不動；同一塊地連放是同一塊重來（不疊）；最多幾塊；大的痕跡就是大', () => {
  const p = createPrints(() => 0), ink = i => p.data[i * 54 + 7], span = i => { const xs = Array.from({ length: PRINTS.patch ** 2 * 6 }, (_, k) => p.data[(PRINTS.max + i * PRINTS.patch ** 2) * 54 + k * 9]).filter(Boolean); return Math.max(...xs) - Math.min(...xs); };
  p.stamp(KIND.shoe, 1, 0.5, 1, 0); p.stamp(KIND.paw, 2.9, 0.5, 1, 0); p.stamp(KIND.shoe, 9, 0.5, 1, 0); p.blast(0.5, 0.5, 2.5); assert.equal(ink(0), 0, 'wiped'); near(ink(1), 0.35, 1e-6, 'half gone at the rim'); assert.equal(ink(2), 1, 'untouched outside'); near(span(0), 5 + 2 * PRINTS.brim, 0.01, '2 cells each way and a half, and a brim for what rolled out');
  const one = p.live().length; p.step(1, 0); p.blast(1.2, 0.5, 2.5); assert.equal(p.live().length, one, 'the same patch again'); p.blast(30, 0.5, 5.5); near(span(1), 11 + 2 * PRINTS.brim, 0.01, 'a bigger skill, a bigger mark'); for (let i = 0; i < 20; i++) p.blast(60 + i * 20, 0, 2.5); assert.ok(p.live().filter(r => r[0] >= PRINTS.max).length <= PRINTS.blasts);
  p.stamp(KIND.shoe, 440, 0, 1, 0); assert.equal(ink(3), 1, 'walking over it leaves fresh prints'); p.step(PRINTS.life + 1, 0); assert.deepEqual(p.live(), [], 'filled in after the same time as a footprint');
});

void test('大招: 一套規則、大小不同——小的一個坑、中的 3～5 個錯開、大的整片翻亂再落 8～12 個；一波一波多，先落在被打中的怪腳下；坑都在範圍裡，全場最多 24 個', () => {
  const waves = (R, n, spots = []) => { const p = createPrints(() => 0), many = []; for (let i = 0; i < n; i++) { p.blast(10, 10, R, spots); many.push(p.blasts[0].pits.length); p.step(0.6, 0); } return { b: p.blasts[0], many }; };
  const small = waves(2.5, 1), mid = waves(3.5, 2), big = waves(7.5, 4); assert.deepEqual(small.many, [1]); assert.deepEqual(small.b.pits[0].slice(0, 2), [0, 0], 'right where it landed'); assert.ok(mid.many[0] >= 3 && mid.many[1] > mid.many[0] && mid.many[1] <= 5, `${mid.many}`);
  assert.ok(big.many.every((n, i) => !i || n > big.many[i - 1] || n === 12) && big.many[0] < 8 && big.many[3] >= 8 && big.many[3] <= 12, `${big.many}`); assert.deepEqual(waves(7.5, 9).many.at(-1), 12, 'and never more');
  const turned = b => b.jobs.filter(j => j[3] < 0).length; assert.deepEqual([small.b, mid.b, big.b].map(turned), [0, 0, 1], 'only the big one turns the whole ground over, once'); assert.equal(big.b.jobs[0][3], -1, 'and before its pits'); assert.equal(turned(waves(2.5, 3).b), 1, 'a small one that keeps hitting the same spot does too');
  for (const { b } of [small, mid, big]) for (const [x, z, r] of b.pits) assert.ok(Math.hypot(x, z) + r <= b.R + 1e-6 && r > 0.3, 'inside the range'); for (const { b } of [small, mid, big]) for (const [x, z, half, kind] of b.jobs) assert.ok(kind < 0 || Math.hypot(x, z) + (kind === 3 ? half * 0.85 : 0) <= b.F + 1e-6, 'nothing printed past the edge of its sheet'); const sizes = big.b.pits.map(q => q[2]); assert.ok(Math.max(...sizes) > 1.5 * Math.min(...sizes), 'not all alike');
  for (const [say, { b }, most] of [['small', small, 0.95], ['mid', mid, 0.8]]) { // 只畫有東西的那幾格
    const p = createPrints(() => 0); p.blast(10, 10, b.R); const q = p.blasts[0], first = PRINTS.max * 54, cell = 2 * q.F / q.side; let on = 0; for (let i = 0; i < q.n; i++) { const xs = [0, 1, 2, 3, 4, 5].map(k => p.data[first + i * 54 + k * 9] - 10), zs = [0, 1, 2, 3, 4, 5].map(k => p.data[first + i * 54 + k * 9 + 2] - 10), ink = p.data[first + i * 54 + 7], gap = Math.min(...q.marks.map(([x, z, r]) => Math.hypot(Math.max(Math.min(...xs) - x, 0, x - Math.max(...xs)), Math.max(Math.min(...zs) - z, 0, z - Math.max(...zs))) - r)); if (ink >= 0) on++; assert.equal(ink >= 0, gap < 0, `${say}: patch ${i} is drawn only when something reaches it (${gap.toFixed(2)})`); }
    assert.ok(on > 0 && on * cell * cell < most * (2 * q.F) ** 2, `${say}: ${on} of ${q.n}`); }
  const foes = [[12, 11], [8.5, 9]], hit = waves(3.5, 1, [...foes, [30, 30]]).b.pits; for (const [i, [x, z]] of foes.entries()) near(Math.hypot(hit[i][0] + 10 - x, hit[i][1] + 10 - z), 0, 1e-6, 'under the ones it hit'); assert.ok(hit.every(([x, z]) => Math.hypot(x, z) < 3.5), 'not under one far outside');
  // 一直放大招：新的每次都打得出坑，占著名額的最多 24 個；滿了讓最舊的那塊先填平（2.2 秒內），不是新的沒有、也不是舊的「啪」一下不見
  const p = createPrints(() => 0), held = () => p.blasts.filter(b => !b.hurry && p.clock - b.born + b.late < PRINTS.life), sum = () => held().reduce((n, b) => n + b.pits.length, 0); let most = 0;
  for (let k = 0; k < 12; k++) { for (let i = 0; i < 2; i++) { const was = p.blasts.map(b => [b.x, p.left(b)]); p.blast(k * 40, 0, 3.5); const taken = was.find(([x], j) => p.blasts[j].x !== x); assert.ok(!taken || taken[1] < 0.6, `the place it takes was already filling in: ${taken?.[1]}`); most = Math.max(most, sum()); p.step(0.6, 0); } const mine = p.blasts.find(b => b.x === k * 40); assert.ok(mine.pits.length >= 4, `blast ${k} still digs its pits`); assert.ok(!mine.hurry); } assert.ok(most <= 24 && most > 12, `${most} at most`);
  // 占滿畫面的大招同時只留一塊：坑那一層最多大約畫一整個畫面
  const old = createPrints(() => 0), area = () => old.blasts.reduce((n, b) => n + (!b.hurry && old.clock - b.born + b.late < PRINTS.life ? b.area : 0), 0); for (let i = 0; i < 4; i++) old.blast(0, 0, 7.5); const [first] = old.blasts; assert.ok(first.area > 200 && first.area < PRINTS.area && !first.hurry, `${first.area} cells`); for (let k = 0; k < 2; k++) old.blast(60 + k * 20, 0, 2.5); assert.ok(first.hurry && old.blasts.slice(1, 3).every(b => !b.hurry && b.area < 45), 'the oldest makes room'); assert.ok(area() <= PRINTS.area);
  assert.equal(old.live().filter(r => r[0] >= PRINTS.max).length, 3, 'still there, filling in'); old.step(PRINTS.rush * 0.5, 0); assert.ok(first.late > PRINTS.life * 0.4 && old.live().length === 3); old.step(PRINTS.rush * 0.6, 0); assert.equal(old.live().length, 2, 'filled in within two seconds or so'); for (let k = 0; k < 8; k++) { old.blast(200 + k * 40, 0, 7.5); assert.ok(area() <= PRINTS.area, `${area()}`); assert.equal(old.blasts.filter(b => !b.hurry && b.area > 150 && old.clock - b.born < 1).length, 1, 'one that fills the screen at a time'); }
});

void test('大招: 大的整片翻過去，底下別塊的那幾格就不畫——三個人同時放大招，坑也只疊一層；小的落在大的上面不會挖掉它', () => {
  const p = createPrints(() => 0), boxes = () => p.blasts.flatMap((b, k) => (p.left(b) > 0.01 ? Array.from({ length: b.n }, (_, i) => (PRINTS.max + k * PRINTS.patch ** 2 + i) * 54).filter(o => p.data[o + 7] >= 0).map(o => { const v = d => Array.from({ length: 6 }, (_, c) => p.data[o + c * 9 + d]); return [Math.min(...v(0)), Math.max(...v(0)), Math.min(...v(2)), Math.max(...v(2))]; }) : []));
  const layers = (cx, cz, r) => { const all = boxes(); let n = 0, sum = 0, most = 0; for (let x = -r; x <= r; x += 0.31) for (let z = -r; z <= r; z += 0.31) if (Math.hypot(x, z) < r) { const k = all.filter(q => cx + x > q[0] && cx + x < q[1] && cz + z > q[2] && cz + z < q[3]).length; n++; sum += k; most = Math.max(most, k); } return [sum / n, most]; };
  for (const [x, z] of [[0, 0], [5, 0], [2.5, 4.6]]) p.blast(x, z, 7.5); assert.equal(p.blasts.filter(b => p.left(b) > 0.01).length, 3, 'three separate ones'); assert.equal(layers(2.5, 4.6, 4)[1], 1, 'one layer under the newest'); const [mean] = layers(2.5, 4.6, 7.5); assert.ok(mean < 1.4, `${mean.toFixed(2)} layers over its whole range`);
  const shrunk = p.blasts.find(b => b.x === 0); let on = 0; for (let i = 0; i < shrunk.n; i++) if (p.data[(PRINTS.max + p.blasts.indexOf(shrunk) * PRINTS.patch ** 2 + i) * 54 + 7] >= 0) on++; near(shrunk.area, on * (2 * shrunk.F / shrunk.side) ** 2, 1e-6, 'and it counts for less'); assert.ok(p.take().length <= 8);
  const q = createPrints(() => 0); for (let i = 0; i < 4; i++) q.blast(0, 0, 7.5); const [big] = q.blasts, before = big.area; q.blast(5, 0, 2.5); assert.equal(big.area, before, 'a small one lands on top of it');
});

void test('大招: 打在沙地和草地的交界——坑只長在沙那一邊，到邊上慢慢沒了；整片都不是沙的格子不畫', () => {
  const p = createPrints(() => 0, x => x < 10); for (let i = 0; i < 4; i++) p.blast(10, 10, 7.5, [[13, 10], [6, 9]]); const [b] = p.blasts; assert.ok(b.pits.length >= 8 && b.pits.every(([x]) => x < 0), 'every pit on the sand side'); assert.ok(b.pits.some(([x, z]) => Math.hypot(x + 4, z + 1) < 1e-6) && !b.pits.some(([x]) => x > 0), 'under the one standing on sand, not under the one on the grass');
  const first = PRINTS.max * 54, corners = Array.from({ length: b.n * 6 }, (_, i) => [p.data[first + i * 9], p.data[first + i * 9 + 2], p.data[first + i * 9 + 7]]); for (const [x,, ink] of corners) assert.ok(x < 10 ? ink !== 0 : ink <= 0, `ink ${ink} at ${x}`);
  const quads = Array.from({ length: b.n }, (_, i) => corners.slice(i * 6, i * 6 + 6)); assert.ok(quads.some(q => q.some(c => c[2] === 1) && q.some(c => c[2] === 0)), 'it fades out across the border'); assert.ok(quads.filter(q => q.every(c => c[0] >= 10)).every(q => q.every(c => c[2] === -1)), 'and is not drawn beyond it'); const far = quads.filter(q => q.every(c => c[0] < 10 && Math.hypot(c[0] - 10, c[1] - 10) > 8.3)); assert.ok(far.length > 0 && far.every(q => q.every(c => c[2] === -1)), 'nor past the circle');
});

void test('大招: 光——左右照真的太陽，上下一定從畫面上方來（從下面來的話人眼會把坑看成土堆）；長度 1、鏡頭轉了跟著轉', () => {
  for (const turn of [0, 0.7, 2.4]) { const c = Math.cos(turn), n = Math.sin(turn), view = [c, 0, n, 0, 0, 1, 0, 0, -n, 0, c, 0, 0, 0, -40, 1], right = [c, -n], up = [-n, -c]; // 畫面往右、往上在地上是哪邊
    for (const [side, away] of [[1, -1], [-1, -1], [0.2, -1], [1, 1], [-1, 0.1]]) { const k = Math.hypot(side, away), [x, z, lean] = lampOf(view, [(side * right[0] + away * up[0]) / k, (side * right[1] + away * up[1]) / k, 1.1]), s = x * right[0] + z * right[1], u = x * up[0] + z * up[1]; near(Math.hypot(x, z), 1, 1e-6, 'a direction'); assert.ok(u > 0.3, `from above: ${u}`); assert.ok(s * side > 0, 'the same side as the sun'); assert.equal(lean, 1.1); } }
});

void test('技能範圍: 照伺服器技能資料（暴風雪 5、隕石 3、箭雨 1～2、狂擊 2，裝備給的更高級另計）；一般單體招沒有；沒聽過的沒有', () => {
  assert.deepEqual([[89, 10], [83, 10], [83, 11], [47, 3], [47, 10], [7, 10], [7, 11], [5, 10], [999999, 1], [undefined, 1]].map(([id, lv]) => areaOf(id, lv)), [5, 3, 16, 1, 2, 2, 4, 0, 0, 0]); assert.equal(areaOf(7), 2, 'no level: the first');
});

void test('大招: 照範圍掀開沙——以落點為中心、大小跟著技能；查不到的照同時打中的那幾隻推算；單體招沒有；全部有範圍的技能都不出錯', () => {
  const cast = (id, level, { spot = null, hits = 1, soil = LOOK.sand } = {}) => {
    const me = someone(10, 10, { objecttype: 0 }), foes = [someone(12, 10), someone(10, 13), someone(8, 10)], w = world([me, ...foes], { soil, area: skill => { const r = areaOf(skill, level); return r ? { r, ...spot } : null; } }), t = w.run(0, 600);
    for (const f of foes.slice(0, hits)) { w.logic.cast(f.GID, me.GID, id); w.logic.hit(900, f, t + 10); } w.run(t, 600); return { ...w, dust: rows(w.logic.waves, 3)[0] };
  };
  const small = cast(7, 10), big = cast(89, 10, { spot: { x: 14, z: 10 } }); assert.equal(small.blasts.length, 1); assert.deepEqual(small.blasts[0].slice(0, 3), [10.5, 10.5, 2.5], 'around the one who swung it'); assert.deepEqual(big.blasts[0].slice(0, 3), [14.5, 10.5, 5.5], 'where it landed'); assert.deepEqual(small.blasts[0][3], [[12.5, 10.5]], 'and who was standing there');
  assert.ok(small.dust && big.dust && big.dust[5] > small.dust[5], 'more ground thrown up'); assert.equal(cast(5, 10).blasts.length, 0, 'a single-target blow leaves the ground alone'); assert.equal(cast(777777, 1).blasts.length, 0);
  const guess = cast(777777, 1, { hits: 3 }); assert.equal(guess.blasts.length, 1); assert.ok(guess.blasts[0][2] > 2.5 && guess.blasts[0][2] < 4, `as far as it reached: ${guess.blasts[0][2]}`); for (const soil of [LOOK.snow, -1]) assert.equal(cast(89, 10, { soil }).blasts.length, 0, 'pits only in sand');
  for (const id of areaIds()) for (const level of [1, 5, 11]) { const r = cast(id, level); for (const b of r.blasts) assert.ok(b.slice(0, 3).every(Number.isFinite) && b[2] <= TOUCH.widest + 0.5 && b[3].flat().every(Number.isFinite), `skill ${id}`); assert.ok(!r.dust || r.dust[5] <= TOUCH.dust); }
});

void test('大招的塵: 貼地滾的全場最多 16 片，新的一波拿到完整的份、舊的 0.2 秒內讓掉；怪同時倒地不會把它擠掉；下雨時是一圈水，沒有這層塵', () => {
  const me = someone(10, 10, { objecttype: 0 }), foes = Array.from({ length: 5 }, (_, i) => someone(8 + i, 12)), w = world([me, ...foes], { area: () => ({ r: 7, x: 10, z: 10 }) }), dust = () => rows(w.logic.waves, 3).filter(r => r[4] > 0 && !r[6]);
  let t = w.run(0, 600); const cast = (list = foes) => { for (const f of list) { w.logic.cast(f.GID, me.GID, 85); w.logic.hit(900, f, t + 10); } };
  for (let k = 0; k < 6; k++) { cast(); t = w.run(t, 100); const now = dust(); assert.ok(now.reduce((n, r) => n + r[4], 0) <= PART.billow, `wave ${k}: ${now.map(r => r[4])}`); assert.equal(now.at(-1)[4], PART.billow - 2, 'the newest has all of its dust'); const old = rows(w.logic.waves, 3).filter(r => r[6]); assert.ok(old.every(r => r[6] <= now.at(-1)[3] + 0.001 && r[6] > r[3]), 'the ones before it give way from that moment'); t = w.run(t, 500); }
  for (const f of foes) f.action = ACTION.DIE; t = w.run(t, 400); assert.equal(dust().length, 1, 'five bodies falling into it raise no rings of their own'); assert.equal(dust()[0][5], TOUCH.dust); assert.ok(w.logic.waves.n <= MAX.waves);
  const alone = world([me, someone(11, 10)]); let u = alone.run(0, 600); alone.logic.people[1].e.action = ACTION.DIE; u = alone.run(u, 400); const [small] = rows(alone.logic.waves, 3); assert.equal(small[4], 4, 'one body: a small puff'); alone.run(u, TOUCH.last[LOOK.sand] * 1000 + 300); assert.equal(alone.logic.waves.n, 0, 'settled');
  const three = [11, 12, 9].map(x => someone(x, 11)), g = world([me, ...three], { wet: true }), v = g.run(0, 600); for (const f of three) { g.logic.cast(f.GID, me.GID, 83); g.logic.hit(900, f, v + 10); } g.run(v, 100); near(rows(g.logic.waves, 3)[0][4], 0.3, 1e-6, 'a ring of water, no rolling dust');
});

void test('平衡器: 給 0 成（第 2 級起）＝整組關：印坑、地面、人物之後三個入口一個指令都不送，關著時打中的不記、回來不補；回來時腳印還照時間填平；衣服照樣慢慢乾', () => {
  const me = someone(10, 10, { objecttype: 0 }), foe = someone(11, 10), s = stage({ soil: LOOK.sand, list: [me, foe] }), TYPE = { HEAL: 1, SP: 2, MISS: 4, CRIT: 8 }, swing = () => { s.touch.logic.cast(foe.GID, me.GID, 85); s.touch.hit(900, foe, s.now(), 0, TYPE); }; for (let i = 0; i < 40; i++) s.frame({ rain: 1, wet: 1 });
  me.position[0] += 1.3; s.frame(); swing(); for (let i = 0; i < 12; i++) s.frame(); assert.ok(s.ground().length > 1 && s.frame().drawn > 0, 'on: prints, dust, spray'); const soaked = s.touch.wear()[0];
  s.frame({ share: 0 }); const from = s.calls.length; for (let i = 0; i < 90; i++) { if (i % 20 === 0) swing(); s.touch.bake(); assert.deepEqual(s.ground(), []); assert.equal(s.frame({ share: 0, rain: 1.6, wet: 1 }).drawn, 0); } assert.equal(s.calls.length, from, 'off: not one command'); assert.deepEqual([s.touch.logic.people.length, s.touch.logic.waves.n], [0, 0]); assert.ok(s.touch.wear()[0] > soaked, 'clothes keep getting wet: it is one number, not a pass');
  for (let i = 0; i < 20; i++) s.frame(); assert.equal(s.touch.logic.waves.n + s.touch.logic.hits.n, 0, 'what landed meanwhile is not thrown up late'); assert.ok(s.ground().length > 0, 'the prints are still there'); for (let i = 0; i < 120; i++) s.frame({ share: 0 }, 250); s.frame(); assert.deepEqual(s.ground(), [], 'and were filling in all along');
});

void test('雨: 腳邊的水花和水圈一起、同一個人隔 0.7 秒才一次；濕的石板、沙地也濺水', () => {
  const me = someone(10, 10, { objecttype: 0 }), { logic, run } = world([me], { soil: -1, wet: true, pool: 0.8 }), seen = new Map(); run(0, 400); run(400, 3000, (() => { const go = walk(me, 1, 0, 18); return () => { go(); for (const r of rows(logic.steps, 2)) seen.set(r[3], r); }; })());
  const steps = [...seen.values()]; assert.ok(steps.length >= 3 && steps.length <= 5, `${steps.length} in 2.7 s`); assert.ok(steps.every(r => Math.floor(r[7]) === LOOK.water && r[7] % 1 > 0.7)); for (let i = 1; i < steps.length; i++) assert.ok(steps[i][3] - steps[i - 1][3] >= TOUCH.ringMs / 1000 - 0.001);
});

void test('雨: 頭肩水花從圖的邊緣那一點彈出來（≤3 點）、往外、0.15 秒就沒了；只在頭和肩；不超過上限；雨停就沒有', () => {
  const me = someone(10, 10, { objecttype: 0 }), crowd = Array.from({ length: 40 }, (_, i) => someone(8 + (i % 7), 8 + Math.floor(i / 7))), E = { ...box(0.9), edge: Float32Array.from({ length: 72 }, (_, i) => { const x = -0.9 + 1.8 * Math.floor(i / 2) / 35; return i % 2 ? (Math.abs(x) > 0.5 ? 0.35 : 1.8 - 1.2 * Math.abs(x)) : x; }) }, /* 兩側低垂的部分（下襬、尾巴）不算肩膀 */ { logic, run } = world([me, ...crowd], { wet: true, shape: () => E }), born = new Map(); let most = 0;
  run(0, 400); run(400, 4000, () => { most = Math.max(most, logic.crowns.length); for (const c of logic.crowns) born.set(c, c.p); }); assert.ok(born.size > 200 && most <= MAX.crowns, `${born.size} splashes, ${most} at once`);
  const px = 127; for (const [c, p] of born) { // 畫面上一格 127 點（手機預設鏡頭）
    let d = Infinity; for (let i = 0; i < E.edge.length; i += 2) d = Math.min(d, Math.hypot(E.edge[i] - c.x, E.edge[i + 1] - c.y) * px); assert.ok(d <= 3, `born ${d.toFixed(1)} px off the edge`); assert.ok(c.y >= E.top * TOUCH.shoulder - 1e-6, 'off the head or the shoulders'); assert.ok(logic.people.includes(p));
    const lean = c.way / 15.5 - 1; if (c.x < -0.2) assert.ok(lean < 0.05, 'the left shoulder throws it left'); if (c.x > 0.2) assert.ok(lean > -0.05, 'the right one right');
  }
  assert.ok([...born].filter(([, p]) => p.e === me).length > 40, 'the hero gets the most'); const { crown, crowns, people } = logic; crowns.forEach((c, i) => assert.equal(crown[i * 4 + 3] % 32, people.indexOf(c.p)));
  logic.step(5000, 0.016, 0); logic.step(5000 + CROWN_LIFE * 1000 + 20, 0.016, 0); assert.equal(logic.crowns.length, 0, 'gone 0.15 s later');
});

void test('動作圖: 現在畫的是第幾張，和原廠 EntityRender.js calcAnimation 同一套（站著看頭的方向、走路看走了多遠、其餘看時間）', () => {
  const acts = n => ({ delay: 100, animations: Array(n).fill({}) }), pc = more => someone(0, 0, { objecttype: 0, action: 0, headDir: 0, animation: { tick: 1000, frame: 0, repeat: true, play: true, length: 0, speed: 0 }, ...more });
  assert.equal(frameOf(pc({ headDir: 2 }), acts(3), false, 9999), 2, 'standing body: the head direction'); assert.equal(frameOf(pc({ headDir: 1 }), acts(9), true, 1000 + 450), 3 + 4 % 3, 'a three-frame hat: a third of the frames per head direction');
  assert.equal(frameOf(pc({ action: ACTION.WALK, walk: { _motionPhase: 13.7 } }), acts(8), false, 0), 5, 'walking: by the distance walked'); assert.equal(frameOf(pc({ action: ACTION.WALK, walk: { _motionPhase: 13.7 } }), acts(8), true, 0), 5, 'the head keeps step');
  const once = pc({ action: 5, animation: { tick: 1000, frame: 0, repeat: false, play: true, length: 0, speed: 50 } }); assert.deepEqual([1000, 1049, 1120, 9000].map(t => frameOf(once, acts(6), false, t)), [0, 0, 2, 5], 'a swing plays once at its own speed'); assert.equal(frameOf(pc({ action: 5, animation: { play: false, frame: 4 } }), acts(6), false, 5000), 4, 'held on a frame');
  assert.equal(frameOf(someone(0, 0, { animation: { tick: 0, frame: 0, repeat: true } }), acts(4), false, 650), 2, 'a monster just loops'); assert.equal(frameOf(pc({}), acts(0), false, 0), 0);
});

void test('命中: 沒打中、補血不濺；同一隻 0.3 秒一次、全場 0.34 秒最多 4 次；同時三隻以上是一個大環；未來才落下的等到那一刻', () => {
  const me = someone(10, 10, { objecttype: 0 }), foes = Array.from({ length: 12 }, (_, i) => someone(11 + (i % 4), 9 + Math.floor(i / 4))), { logic, run } = world([me, ...foes]); let t = run(0, 600); const count = () => { const n = logic.hits.n; return n; };
  logic.hit(0, me, t); logic.hit(-5, foes[0], t); logic.hit(NaN, foes[0], t); logic.hit(undefined, foes[0], t); logic.hit(100, null, t); logic.hit(100, someone(10, 11), t); t = run(t, 40); assert.equal(count(), 0);
  me.targetGID = foes[0].GID; logic.hit(100, foes[0], t); t = run(t, 30); assert.equal(count(), 1); const [first] = rows(logic.hits, 3); near(first[4], 1 / Math.SQRT2, 0.01, 'away from the attacker'); logic.hit(100, foes[0], t + 100); t = run(t, 200); assert.equal(count(), 1, 'the same one within 0.3 s');
  logic.hit(100, foes[1], t + 1200); t = run(t, 600); const early = count(); t = run(t, 700); assert.ok(count() > 0 && early <= 1, 'lands when the number says');
  t = run(t, 2000); assert.equal(count(), 0, 'over'); for (const f of foes) { logic.cast(f.GID, me.GID); logic.hit(100, f, t + 10); } run(t, 60); assert.equal(logic.waves.n, 1); assert.ok(count() <= 3, `${count()} bursts with the ring`);
  for (let i = 0; i < 500; i++) logic.hit(100, foes[i % 12], t + 5000 + i); run(t, 100); assert.ok(logic.hits.n <= MAX.hits && logic.waves.n <= MAX.waves, 'never more than the fixed size');
});

void test('換圖、回到畫面: 清掉之後沒有上一張圖的東西；毛毛雨、中雨、暴雨的水花機率 0.2、0.6、1，沒雨 0', () => {
  const me = someone(10, 10, { objecttype: 0 }), foe = someone(11, 10), { logic, marks, run } = world([me, foe], { wet: true }); let t = run(0, 600); logic.hit(100, foe, t); foe.action = ACTION.DIE; t = run(t, 40); assert.ok(logic.hits.n); logic.clear();
  assert.deepEqual([logic.people.length, logic.steps.n, logic.hits.n, logic.waves.n], [0, 0, 0, 0]); run(t, 1000); assert.equal(marks.length, 0, 'a fall from the last map leaves nothing here'); assert.equal(logic.hits.n, 0);
  for (const [rain, want] of [[0, 0], [0.01, 0], [0.35, 0.2], [1, 0.6], [1.6, 1], [3, 1]]) near(crownChance(rain), want, 0.001, `rain ${rain}`);
});

void test('地面種類: 只認得沙和雪（照貼圖名，英文大小寫、斜線都一樣）；草地、泥土、石板、沒聽過的都是 0＝沒有反應；一塊地＝2×2 走路格', () => {
  const kr = s => String.fromCharCode(...s), field = 'ÇÊµå¹Ù´Ú\\', sand = `${field}moc_${kr([0xb8, 0xc7, 0xb6, 0xa5])}08.bmp`; // 필드바닥、moc_맨땅（夢羅克的地；原始位元組）
  assert.equal(kindOf(sand), LOOK.sand); assert.equal(kindOf(sand.replace('moc', 'MOC').replace('.bmp', '.BMP').replace('\\', '/')), LOOK.sand); assert.equal(kindOf(`${field}xmas_${kr([0xb4, 0xab, 0xb9, 0xd9, 0xb4, 0xda])}01.bmp`), LOOK.snow, 'xmas_눈바닥（雪地）');
  assert.equal(kindOf(`${field}${kr([0xb6, 0xf3, 0xc7, 0xef, 0xc7, 0xca, 0xb5, 0xe5])}_03.bmp`), LOOK.sand, '라헬필드（拉赫的沙漠）');
  assert.equal(kindOf(`${field}${kr([0xbb, 0xe7, 0xb8, 0xb7, 0xb5, 0xb5, 0xbd, 0xc3])}_09.bmp`), LOOK.sand, '사막도시_09（維恩斯的沙）');
  for (const [say, name] of [['prt_초원（草原）', `${field}prt_${kr([0xc3, 0xca, 0xbf, 0xf8])}01.bmp`], ['prt_흙（土）', `${field}prt_${kr([0xc8, 0xeb])}02.bmp`], ['prt_도시（城裡石板）', `${field}prt_${kr([0xb5, 0xb5, 0xbd, 0xc3])}02.bmp`], ['水底下', 'BACKSIDE.BMP'], ['世界樹的土步道（顏色像沙）', 'fild02\\jt_campf_001.bmp'], ['天津町的枯草地（顏色像沙，下同）', `${field}${kr([0xc0, 0xcf, 0xba, 0xbb, 0xb9, 0xd9, 0xb4, 0xda])}01.bmp`], ['夢羅克城內石板', `${field}moc_${kr([0xbc, 0xba, 0xb3, 0xbb])}02.bmp`], ['拉赫城內石板', `${field}${kr([0xb6, 0xf3, 0xc7, 0xef, 0xb8, 0xb6, 0xc0, 0xbb, 0xb9, 0xd9, 0xb4, 0xda])}_01.bmp`], ['起司城黃地', 'lasagna\\las_city_bot01.bmp'], ['花', 'eclage\\ecl_flower.bmp'], ['夢羅克的城牆', `${kr([0xb8, 0xf0, 0xb7, 0xce, 0xc4, 0xda])}\\mo-castle-w5.bmp`], ['維恩斯的紅色裂岩', `${field}${kr([0xbb, 0xe7, 0xb8, 0xb7, 0xb5, 0xb5, 0xbd, 0xc3])}_08.bmp`], ['夢羅克的山壁', `${field}moc_${kr([0xb8, 0xc7, 0xb6, 0xa5])}09.bmp`], ['冰', `${field}${kr([0xbe, 0xf3, 0xc0, 0xbd, 0x5f, 0xc0, 0xfd, 0xba, 0xae, 0xbf, 0xac, 0xb0, 0xe1, 0x30, 0x33])}.bmp`], ['沒聽過的', 'nobody-knows.bmp'], ['沒有名字', undefined]]) assert.equal(kindOf(name), 0, say);
  assert.deepEqual([...groundKinds({ width: 2, height: 2, textures: ['backside.bmp', sand], tiles: [{ texture: 1 }, { texture: 0 }], surfaces: [{ tile_up: 0 }, { tile_up: 1 }, { tile_up: -1 }, { tile_up: 0 }] })], [LOOK.sand, 0, 0, LOOK.sand]);
  assert.equal(groundKinds({ width: 2, height: 2, textures: [] }), null);
});

void test('海邊的淺灘：格子只寫「可以走」，地面低於水位就算踩在水裡（夜光海樣片：在水裡走，腳邊冒出乾沙的塵）；水面以上、沒有水的圖照舊', () => {
  const Altitude = { TYPE: { WALKABLE: 2, WATER: 4 }, getCellType: x => (x === 9 ? 6 : 2), getCellHeight: x => 0.5 - x }, water = { vertCount: 6, level: 1 }, at = (x, w = water) => wading(Altitude, w, x, 3.5); // 地面往外海一格低一格，水位在 −1
  assert.deepEqual([at(1), at(2.5), at(9.5)], [false, true, true]); assert.deepEqual([at(2.5, { vertCount: 0, level: 1 }), at(2.5, null), at(9.5, null)], [false, false, true]);
  const surf = { ...water, waveHeight: 0.4 }; assert.deepEqual([at(1.5), at(1.5, surf), at(1, surf)], [false, true, false], '浪一直蓋過的濕沙也不揚塵，再高就是乾的');
});

// ---- 畫的那一半：假 gl 數指令
const EYE = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -10.5, 0, -40, 1]), LENS = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0]);
const PICTURE = { frames: [{ type: 0, width: 35, height: 70, data: new Uint8Array(35 * 70).fill(1) }], old_rgba_index: 1 }, POSES = { actions: Array(104).fill({ delay: 100, animations: Array(3).fill({ pos: [], layers: [{ index: 0, spr_type: 0, scale: [1, 1], color: [1, 1, 1, 1], pos: [0, -30], is_mirror: false }] }) }) }; // 每個動作都是一塊長方形的人
function stage({ soil = null, list = null } = {}) {
  let t = 1000; const { gl, calls } = fakeGl(), draws = [], me = someone(10, 10, { objecttype: 0 }), all = list ?? [me], glState = { blend: ['A', 'B', 'C', 'D'], program: 'before', depthMask: true }, sent = [];
  const real = gl, wrap = new Proxy(real, { get: (o, k) => (k === 'getExtension' ? () => ({ COMPLETION_STATUS_KHR: 37297 }) : k === 'createProgram' ? () => ({}) : k === 'getProgramParameter' ? () => true /* 背景編好了 */ : k === 'drawArrays' ? (mode, first, n) => { draws.push(n); } : k === 'uniform4fv' ? (l, v) => { sent.push([l?.n, v.length]); } : k === 'useProgram' ? p => { calls.push(['use', p]); } : Reflect.get(o, k)) });
  const touch = installTouch({ gl: wrap, glState, WebGL: { createShaderProgram: (g, vs) => ({ vs }) }, EntityManager: { forEach: fn => all.forEach(fn), get: id => all.find(e => e.GID === id) ?? null }, EffectManager: {}, Client: { loadFile: name => (name.endsWith('.act') ? POSES : PICTURE) }, Camera: { direction: 0, zoom: 125 }, hero: () => all[0], surface: () => ({ tex: {}, grid: [4, 4] }), noise: {}, height: () => 0, now: () => t });
  touch.onMap(soil === null ? null : { kinds: new Uint8Array(400 * 400).fill(soil), width: 400, height: 400 });
  const plan = more => ({ tick: t, view: EYE, proj: LENS, rain: 0, wet: 0, sand: 0, wind: [1, 0.2], gust: 0.3, tint: [1, 1, 1], sun: [0.6, 0.8], share: 1, zoom: 125, ...more });
  return { touch, me, draws, calls, sent, now: () => t, frame(more, ms = 16.7) { t += ms; const from = calls.length; draws.length = 0; const drawn = touch.frame(plan(more)); return { drawn, calls: calls.slice(from) }; }, ground() { draws.length = 0; touch.ground(EYE, LENS, [0.5, -0.7, 0.5], null); return [...draws]; } };
}
void test('成本: 沒下雨、沒颳沙、沒人動＝一個 GL 指令都不送；下雨時一次畫完，怪再多也有上限', () => {
  const s = stage({ soil: LOOK.sand }); for (let i = 0; i < 60; i++) { const r = s.frame(); assert.equal(r.drawn, 0); assert.deepEqual(r.calls, []); } assert.deepEqual(s.ground(), []);
  const crowd = [someone(10, 10, { objecttype: 0 }), ...Array.from({ length: 80 }, (_, i) => someone(6 + (i % 10), 6 + Math.floor(i / 10)))], full = stage({ list: crowd }); for (let i = 0; i < 40; i++) full.frame({ rain: 1.6 });
  const many = full.frame({ rain: 1.6 }); assert.equal(full.draws.length, 1, 'one draw'); assert.ok(many.drawn > 0 && many.drawn <= MAX.crowns * PART.crown);
  for (let i = 0; i < 10; i++) full.frame({ rain: 0 }); assert.equal(full.frame({ rain: 0 }).drawn, 0, 'the rain stopped: the last splash is over in 0.15 s');
});

void test('晴天的草地、泥土、石板: 走路、打中、範圍技、倒地都沒有反應，一個 GL 指令都不送（使用者 12/25 看過樣片：「看起來不如不要」）；同一塊地下雨時照樣濺水', () => {
  const me = someone(10, 10, { objecttype: 0 }), foes = [someone(11, 10), someone(10, 12), someone(9, 10)], s = stage({ soil: 0, list: [me, ...foes] }), TYPE = { HEAL: 1, SP: 2, MISS: 4, CRIT: 8 }; for (let i = 0; i < 40; i++) s.frame();
  const fight = (dead, more) => { const from = s.calls.length; let drawn = 0; for (let i = 0; i < 120; i++) { me.position[0] += i < 60 ? 0.1 : -0.1; if (i % 25 === 0) for (const f of foes) { s.touch.logic.cast(f.GID, me.GID, 89); s.touch.hit(900, f, s.now(), 0, TYPE); } if (i === 60) dead.action = ACTION.DIE; s.touch.bake(); drawn += s.ground().length + s.frame(more).drawn; } return [s.calls.length - from, drawn]; };
  assert.deepEqual(fight(foes[0]), [0, 0]); const [calls, drawn] = fight(foes[1], { rain: 1, wet: 1 }); assert.ok(calls > 0 && drawn > 0, 'the same ground in the rain');
});

void test('大招的塵: 畫在人物之前（地面那一次）；平衡器一減量就先收它，坑留著；沒有塵就不畫', () => {
  const me = someone(10, 10, { objecttype: 0 }), foe = someone(11, 10), s = stage({ soil: LOOK.sand, list: [me, foe] }), rolling = () => s.ground().filter(n => n === (PART.billow - 2) * 6).length; for (let i = 0; i < 40; i++) s.frame(); assert.deepEqual(s.ground(), []);
  s.touch.logic.cast(foe.GID, me.GID, 85); s.touch.logic.hit(900, foe, s.now()); for (let i = 0; i < 12; i++) s.frame(); assert.equal(rolling(), 1, 'one draw, before the people'); s.frame({ share: 0.5 }); assert.equal(rolling(), 0, 'the balancer takes the dust first'); assert.equal(s.touch.logic.waves.n, 1);
  s.frame(); const from = s.calls.length; assert.equal(rolling(), 1); const names = s.calls.slice(from).map(c => c[0]); assert.ok(names.includes('use') && s.calls.slice(from).filter(c => c[0] === 'use').at(-1)[1] === 'before', 'the program from before is back'); for (let i = 0; i < 170; i++) s.frame(); assert.equal(rolling(), 0, 'settled');
});

void test('GL 狀態: 畫完混色、程式、深度都還原；同一格畫第二次（子畫面）只換鏡頭，不多走一步', () => {
  const s = stage({ soil: LOOK.sand }); let r; for (let i = 0; i < 200 && !r?.drawn; i++) r = s.frame({ rain: 1.6 }); const names = r.calls.map(c => c[0]); assert.ok(names.includes('use')); assert.equal(r.calls.filter(c => c[0] === 'use').at(-1)[1], 'before', 'the program from before is back');
  assert.ok(r.calls.some(c => c[0] === 'disable' && c[1] === 'BLEND') && r.calls.some(c => c[0] === 'disable' && c[1] === 'DEPTH_TEST'));
  const me = s.me, before = me.position[0]; me.position[0] = before + 0.9; s.touch.frame({ tick: 7, view: EYE, proj: LENS, rain: 1, wet: 1, sand: 0, wind: [0, 0], gust: 0, tint: [1, 1, 1], sun: [0, 1], share: 1, zoom: 125 }); const n = s.touch.logic.steps.n; me.position[0] += 0.9;
  s.touch.frame({ tick: 7, view: EYE, proj: LENS, rain: 1, wet: 1, sand: 0, wind: [0, 0], gust: 0, tint: [1, 1, 1], sun: [0, 1], share: 1, zoom: 125 }); assert.equal(s.touch.logic.steps.n, n);
});

void test('關著: ?touch=old 時，白天、夜裡、省電、關四種設定的每一個 GL 指令，和沒有這項功能（沒有 Client）時一字不差', () => {
  gfxCallLog(o => installGfx(o)); // 同一個程序的第一次會多問一次畫布大小，先跑掉
  const off = gfxCallLog(o => installGfx({ ...o, Client: { loadFile: () => null }, touching: false })), none = gfxCallLog(o => installGfx({ ...o, touching: false })), on = gfxCallLog(o => installGfx({ ...o, Client: { loadFile: () => null }, touching: true }));
  assert.deepEqual(off.log, none.log); assert.equal(off.gfx.touch, null); assert.ok(on.gfx.touch, 'and the switch does install it'); assert.notDeepEqual(on.log, off.log);
});

void test('著色器: 真的 WebGL2 編得過（人物那支：濕衣服單獨開、和角色受光一起開都要過，編不過人就不見了）；鞋印只暗在鞋印裡、迎光那側亮一點、旁邊一點不變；拖痕中間暗；頭上的水花從給的那一點出來、0.15 秒後什麼都沒有；大招揚起來的塵撐得比白光久、之後就沒了，暗面沙偏暖、雪偏藍', async () => {
  const { chromium } = await import('playwright'), { PRINT_FS, PRINT_VS } = await import('../ops/ro-stack/dashboard/odin-gfx-prints.mjs'), foot = createPrints(() => 0), track = createPrints(() => 0);
  foot.stamp(KIND.shoe, 0, 0, 0, 1); const at0 = { x: 0, z: -0.45, nx: 0.15, nz: 0, v: 0, t: 0 }; track.strip(at0, { ...at0, z: 0.45, v: 0.9 }, 1, false);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage(), out = await page.evaluate(({ people, PRINT_VS, PRINT_FS, TOUCH_VS, TOUCH_FS, foot, track, crown, billow, last, LOOK }) => {
      const c = document.createElement('canvas'); c.width = c.height = 200; const gl = c.getContext('webgl2', { alpha: false }), make = (v, f) => { const p = gl.createProgram(); for (const [k, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const o = gl.createShader(k); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(o)); gl.attachShader(p, o); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p)); return p; };
      const read = () => { const b = new Uint8Array(200 * 200 * 4); gl.readPixels(0, 0, 200, 200, gl.RGBA, gl.UNSIGNED_BYTE, b); return Array.from({ length: 40000 }, (_, i) => b[i * 4]); }, I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      const tex = (unit, f, a, b, w, d) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, a, w, w, 0, b, f, d); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); }; let k = 5; tex(10, gl.FLOAT, gl.RG32F, gl.RG, 1, new Float32Array([0, 0])); tex(11, gl.UNSIGNED_BYTE, gl.RG8, gl.RG, 64, Uint8Array.from({ length: 64 * 64 * 2 }, () => (k = (k * 1103515245 + 12345) >>> 0) >>> 24));
      for (const { vs, fs } of people) make(vs, fs);
      // 正上方往下看 1 格見方：螢幕右＝世界 x、上＝世界 z
      const top = [2, 0, 0, 0, 0, 0, 0.1, 0, 0, 2, 0, 0, 0, 0, 0.5, 1], pr = make(PRINT_VS, PRINT_FS); gl.useProgram(pr); const u = n => gl.getUniformLocation(pr, n); gl.uniformMatrix4fv(u('uMV'), false, I); gl.uniformMatrix4fv(u('uP'), false, top); gl.uniform4f(u('uNow'), 0, 28, 1e6, 2e6); gl.uniform3f(u('uSun'), -1, 0, 1); gl.uniform3f(u('uShade'), 1, 1, 1); gl.uniform1i(u('uField'), 11);
      const lay = data => { gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); for (const [i, n, o] of [[0, 3, 0], [1, 4, 12], [2, 2, 28]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 36, o); } gl.clearColor(0.5, 0.5, 0.5, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.DST_COLOR, gl.SRC_COLOR); gl.drawArrays(gl.TRIANGLES, 0, data.length / 9); return read(); };
      const res = { foot: lay(foot), track: lay(track) }; for (const i of [0, 1, 2]) gl.disableVertexAttribArray(i);
      // 人站在原點；正面看 8 格見方。一朵水花從（0.3, 1.5）那一點往右彈：剛出來、半路、0.16 秒後
      const tp = make(TOUCH_VS, TOUCH_FS), w = n => gl.getUniformLocation(tp, n); gl.useProgram(tp); gl.uniformMatrix4fv(w('uMV'), false, [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, -1, -10, 1]); gl.uniformMatrix4fv(w('uP'), false, [5, 0, 0, 0, 0, 5, 0, 0, 0, 0, -1.02, -1, 0, 0, -0.2, 0]);
      gl.uniform1i(w('uSurf'), 10); gl.uniform1i(w('uNoise'), 11); gl.uniform2i(w('uGrid'), 1, 1); gl.uniform4f(w('uV'), 200, 200, 125, 1); gl.uniform1f(w('uGlow'), 0); gl.uniform3f(w('uTint'), 1, 1, 1); gl.uniform2f(w('uSun'), 0, 1); gl.uniform3i(w('uN'), crown, crown, crown); gl.uniform4fv(w('uAt'), [0, 0, 0, 1]); gl.uniform4fv(w('uCrown'), [0.3, 1.5, 100, 32 * 26]);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); res.splash = [0.02, 0.07, 0.16].map(t => { gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.uniform4f(w('uT'), 100 + t, 0, 0, 1); gl.drawArrays(gl.TRIANGLES, 0, crown * 6); return read(); });
      // 一波 2.5 格的大招落在原點，過了 t 秒：畫到幾個點、平均多偏紅。塵是人物之前那一次（uV.w＝-1）
      gl.uniform3i(w('uN'), 0, 0, 0); gl.uniform4f(w('uV'), 200, 200, 125, -1); gl.disable(gl.DEPTH_TEST); const wave = (look, t) => { gl.uniform4f(w('uT'), 100 + t, 0, 0, 1); gl.uniform4fv(w('uWave'), [0, 0, 0, 100, 9, 2.5, 0, last[look], look, 0.7, 0, 7]); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, billow * 6); const b = new Uint8Array(200 * 200 * 4); gl.readPixels(0, 0, 200, 200, gl.RGBA, gl.UNSIGNED_BYTE, b); let n = 0, warm = 0; for (let i = 0; i < b.length; i += 4) if (b[i] + b[i + 1] + b[i + 2] > 60) { n++; warm += b[i] - b[i + 2]; } return [n, warm / Math.max(1, n)]; };
      res.dust = Object.fromEntries(['sand', 'snow'].map(k => [k, [0.8, 1.3, last[LOOK[k]] + 0.25].map(t => wave(LOOK[k], t))])); res.err = gl.getError(); return res;
    }, { people: [injectSpriteBatch(spriteVs, spriteFs, false, true), injectSpriteBatch(spriteVs, spriteFs, true, true)], PRINT_VS, PRINT_FS, TOUCH_VS, TOUCH_FS, foot: Array.from(foot.data.subarray(0, 54)), track: Array.from(track.data.subarray(0, 54)), crown: PART.crown, billow: PART.billow, last: TOUCH.last, LOOK });
    assert.equal(out.err, 0); const at = (img, x, z) => img[Math.round((z + 0.5) * 200) * 200 + Math.round((x + 0.5) * 200)], plain = at(out.foot, 0.4, 0.4);
    assert.ok(at(out.foot, 0.01, 0.08) < plain - 15, 'the ball of the foot is darker'); assert.ok(at(out.foot, 0, -0.13) < plain - 15, 'and the heel'); assert.ok(at(out.foot, 0.01, 0.08) > plain * 0.6, 'but only a shallow dent'); assert.equal(at(out.foot, 0.3, 0), plain); assert.equal(at(out.foot, 0, -0.35), plain, 'the sand around it is untouched');
    const lit = Math.max(...out.foot); assert.ok(lit > plain + 4 && lit < plain + 45, `one side catches the light: ${plain} → ${lit}`); assert.ok(out.foot.indexOf(lit) % 200 > 100, 'the wall that faces the sun (the sun is at −x)');
    assert.ok(at(out.track, 0, 0) < plain - 8 && at(out.track, 0, 0) > plain * 0.7, 'the drag mark: a shallow middle'); assert.equal(at(out.track, 0.3, 0), plain, 'nothing beside it');
    const spots = img => img.flatMap((v, i) => (v > 40 ? [[i % 200, Math.floor(i / 200)]] : [])), px = 200 / 4, from = [100 + 0.3 * px, 100 + (1.5 + 0.2 - 1) * px]; // 一格 50 點；腳底在畫面中央往下一格，人往上抬 0.2 格
    const [first, mid_, gone] = out.splash.map(spots); assert.ok(first.length > 0 && first.every(([x, y]) => Math.hypot(x + 0.5 - from[0], y + 0.5 - from[1]) <= 3.5), `born at the point it was given: ${JSON.stringify(first.slice(0, 4))} from ${from}`); assert.ok(mid_.length > 0 && mid_.every(([x, y]) => Math.hypot(x - from[0], y - from[1]) < 0.3 * px), 'a small splash'); assert.equal(gone.length, 0, 'gone after 0.15 s');
    for (const [k, [[early], [later], [over]]] of Object.entries(out.dust)) { assert.ok(early > 300 && later > 300, `${k}: thrown up (${early}) and still there when the flash of the skill (about a second) is over (${later})`); assert.equal(over, 0, `${k}: and then gone`); }
    assert.ok(out.dust.sand[0][1] > 25 && out.dust.snow[0][1] < 0, `sand is warm, snow is cold: ${JSON.stringify(out.dust)}`);
  } finally { await browser.close(); }
});

void test('大招: 真的 WebGL2 印坑、貼地——靠光的坡亮、背光的坡暗，太陽換邊就反過來；範圍外一點不變；只在打到的那一格印；填平後不畫、貼圖當場還；連放 6 輪加換圖，存活的貼圖、畫布、緩衝不增加；GL 狀態還原', async () => {
  const { chromium } = await import('playwright'), { readFile } = await import('node:fs/promises'), bad = JSON.parse(process.env.TOUCH_MUTANT ?? 'null') /* 變異測試故意改壞的那一處 */, src = async f => { const text = await readFile(new URL(`../ops/ro-stack/dashboard/${f}`, import.meta.url), 'utf8'); return bad?.file === f ? text.replace(bad.from, () => bad.to) : text; }, url = s => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
  const module_ = url((await src('odin-gfx-prints.mjs')).replace(`'./odin-sand-craters.mjs'`, `'${url(await src('odin-sand-craters.mjs'))}'`)), browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage(), out = await page.evaluate(async from => {
      const M = await import(from), N = 240, c = document.createElement('canvas'); c.width = c.height = N; const gl = c.getContext('webgl2', { alpha: false, antialias: false }), glState = { fb: null, program: null, viewport: [0, 0, N, N], blend: [gl.ONE, gl.ZERO, gl.ONE, gl.ZERO], depthMask: true };
      const make = (_g, v, f) => { const p = gl.createProgram(); for (const [k, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const o = gl.createShader(k); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(o)); gl.attachShader(p, o); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p)); return p; };
      const live = { Texture: 0, Framebuffer: 0, Buffer: 0, VertexArray: 0 }; for (const k of Object.keys(live)) { const make = gl[`create${k}`], drop = gl[`delete${k}`]; gl[`create${k}`] = function () { live[k]++; return make.call(this); }; gl[`delete${k}`] = function (x) { if (x) live[k]--; return drop.call(this, x); }; }
      const P = M.installPrints({ gl, glState, WebGL: { createShaderProgram: make }, height: () => 0 }), I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -40, 0, 1], span = 9, k = 2 / span, top = [k, 0, 0, 0, 0, 0, 0.1, 0, 0, k, 0, 0, 0, 0, 4.5, 1]; // 從 40 格高的正上方往下看 9 格見方：右＝世界 x、上＝世界 z
      const shot = sun => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, N, N); gl.clearColor(0.5, 0.5, 0.5, 1); gl.clear(gl.COLOR_BUFFER_BIT); P.draw(I, top, sun, [1e6, 2e6], false); const b = new Uint8Array(N * N * 4); gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, b); return Array.from({ length: N * N }, (_, i) => b[i * 4]); };
      const res = { idle: P.bake() }; P.prints.blast(0, 0, 2.5, []); P.load(); for (let i = 0; i < 200 && !(res.baked = P.bake()); i++) await new Promise(r => setTimeout(r, 25)); res.again = P.bake();
      res.state = [gl.getParameter(gl.FRAMEBUFFER_BINDING) === null, [...gl.getParameter(gl.VIEWPORT)].join(), gl.isEnabled(gl.BLEND), gl.getParameter(gl.VERTEX_ARRAY_BINDING) === null, gl.getParameter(gl.ACTIVE_TEXTURE) === gl.TEXTURE0].join('|');
      const see = sun => { P.bake(); shot(sun); P.bake(); return shot(sun); }; // 一格＝先印坑再畫地：這一格看到太陽換邊，下一格重算亮暗
      res.left = see([-1, 0, 1]); res.right = see([1, 0, 1]); see([-1, 0, 1]); P.prints.step(M.PRINTS.life * 0.6, 0); res.old = see([-1, 0, 1]); /* 太陽沒動，只有填平：亮暗也要跟著重算 */ P.prints.step(M.PRINTS.life, 0); res.gone = shot([-1, 0, 1]); res.drawn = P.drawn; for (let i = 0; i < 4; i++) P.prints.blast(0, 0, 7.5); P.bake(); res.big = see([-1, 0, 1]); P.prints.blast(0, 0, 7.5); P.bake(); const turned = [0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, -40, 0, 1], before = see([-1, 0, 1]); P.bake(); shot([-1, 0, 1]); P.draw(turned, top, [-1, 0, 1], [1e6, 2e6], false); P.bake(); res.steady = shot([-1, 0, 1]).every((v, i) => v === before[i]); P.free(); res.rounds = []; for (let r = 0; r < 6; r++) { const seen = []; for (let j = 0; j < 4; j++) { P.prints.blast(j * 30, 0, j ? 2.5 : 7.5); P.prints.stamp(0, 0.2, 0.3, 1, 0); P.bake(); shot([-1, 0, 1]); P.prints.step(3, 0); seen.push(live.Texture); } P.prints.step(M.PRINTS.life + 5, 0); P.bake(); const filled = { ...live }; P.free(); res.rounds.push({ most: Math.max(...seen), filled, after: { ...live } }); } res.err = gl.getError(); return res;
    }, module_);
    assert.equal(out.err, 0); const [, , third, ...rest] = out.rounds; assert.ok(third.most > 4, 'the pits do take textures'); assert.equal(third.filled.Texture, 2, 'filled in: only the two pictures of the pits themselves are left'); assert.deepEqual(third.after, { Texture: 2, Framebuffer: 0, Buffer: 0, VertexArray: 1 }, 'a new map takes the rest'); for (const r of rest) assert.deepEqual(r, third, 'round after round the same'); assert.equal(out.idle, 0); assert.ok(out.baked >= 3 && out.baked <= 5, `one small skill: one pit and what rolled out of it: ${out.baked}`); assert.equal(out.again, 0, 'printed once, read afterwards'); assert.equal(out.state, 'true|0,0,240,240|false|true|true'); assert.ok(out.steady, 'another pane with its own camera does not turn the light of the main picture');
    const N = 240, plain = out.left[0], half = (img, side) => { let s = 0, n = 0; for (let z = -0.7; z <= 0.7; z += 0.05) for (let x = 0.35; x <= 1.0; x += 0.05) { s += img[Math.round((z / 9 + 0.5) * N) * N + Math.round((side * x / 9 + 0.5) * N)]; n++; } return s / n; };
    const rim = (img, side) => Math.max(...[0.8, 0.9, 1, 1.1, 1.2, 1.3].map(x => { let v = 0; for (let z = -10; z <= 10; z++) v += img[Math.round((z * 0.05 / 9 + 0.5) * N) * N + Math.round((side * x / 9 + 0.5) * N)] / 21; return v; })); // 坑壁上緣最亮的一條（坑底不管哪邊都比較暗：照不到天光）
    for (const [say, img, far] of [['sun on the left', out.left, 1], ['sun on the right', out.right, -1]]) { const [lit, dark, top, low] = [half(img, far), half(img, -far), rim(img, far), rim(img, -far)]; assert.ok(top > plain + 6 && low < plain, `${say}: the edge of the far wall catches the light (${top.toFixed(1)}), the near one does not (${low.toFixed(1)}), ground ${plain}`); assert.ok(dark < plain - 12 && lit > dark + 25, `${say}: the near wall is dark (${dark.toFixed(1)}), the far one much less (${lit.toFixed(1)})`); }
    for (let i = 0; i < N * N; i++) { const x = (i % N + 0.5) / N * 9 - 4.5, z = (Math.floor(i / N) + 0.5) / N * 9 - 4.5; if (Math.hypot(x, z) > 3.9) assert.equal(out.left[i], plain, 'nothing outside its range'); }
    const rough = img => img.reduce((s, v) => s + Math.abs(v - plain), 0) / img.length; assert.ok(rough(out.old) < rough(out.left) * 0.7 && rough(out.old) > 0.5, `the wind is filling it: ${rough(out.left).toFixed(2)} → ${rough(out.old).toFixed(2)}`); assert.ok(out.gone.every(v => v === plain) && out.drawn === 0, 'filled in: not drawn');
    const bumpy = out.big.filter(v => Math.abs(v - plain) > 6).length / out.big.length; assert.ok(bumpy > 0.55, `a big one turns the whole ground over: ${bumpy.toFixed(2)}`); const mean = out.big.reduce((a, b) => a + b) / out.big.length; assert.ok(mean > plain * 0.8 && mean < plain * 1.05, `not a dark stain (the look sent as stage-blast2 is 0.83): ${mean.toFixed(1)} vs ${plain}`);
  } finally { await browser.close(); }
});
