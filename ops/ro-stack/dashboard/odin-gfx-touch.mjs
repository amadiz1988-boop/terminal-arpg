// G8L-211 雨、風沙、腳下的地碰得到人（使用者 12/24：「那個雨目前跟我們的主角沒有互動…沙漠…類似的物理互動…最低的效能消耗，然後最高的品質」）。
// 每格把「場上最多 24 個人站哪、圖的上緣長怎樣」「誰剛踩下一步」「剛才打中誰」三張小表交給顯示晶片，水花、沙塵、草屑自己算該從誰身上、往哪邊濺；怪再多都是這些。
//   名單 0.25 秒重挑一次；上緣每張動作圖只掃一次（之後查表）；腳步、命中、環有新的或過期才重送；每格只送 24 個位置。沒有東西要畫就不畫。
//   除了濺在身上的水花，沒有任何東西跟著人走（使用者 12/24：「為什麼有一個沙子的東西跟著怪物跟角色，很奇怪」）：水圈、沙塵、腳印都留在當初那個地方。
// 原廠對照：雨只落在地面（vendor/rbl/Renderer/Effects/RainWeather.js:718 Altitude.getCellHeight），沙、煙是固定動畫（DB/Effects/EffectTable.js），都不看人；伺服器端 rAthena 不管畫面。
//   業界：頭肩的水花直接在輪廓上放（Lagarde「Water drop 2a」Remember Me）、只做固定長度的短命事件（對馬戰鬼）。來源與授權見 g211-weather-touch/RESEARCH.md；這裡沒有搬別人的程式。
import { LOOK, MAX, PART, TOUCH_FS, TOUCH_VS } from './odin-gfx-touch-glsl.mjs';
import { KIND, installPrints } from './odin-gfx-prints.mjs';

export const TOUCH = Object.freeze({
  // 每一項各自的開關（1 開、0 關）：crown 頭肩水花、step 腳步、hit 命中與倒地、wave 水圈沙浪、wet 衣服變濕沾沙、sand 沙搬進世界、print 沙地雪地的腳印
  on: Object.freeze({ crown: 1, step: 1, hit: 1, wave: 1, wet: 1, sand: 1, print: 1 }),
  pickMs: 250, fadeMs: 200, keep: 0.8, // 多久重挑一次名單、淡入淡出多久、已在名單裡的距離打幾折（差不多遠的兩隻不會來回換）
  walkers: 6, stride: 0.8, stepMs: 190, jump: 2.6, side: 0.12, // 踩水花的規則學 Environment+（wet-weather.js：走滿一步而且隔 0.19 秒、一次跳太遠是瞬移不算）
  ringMs: 700, // 水窪的大圈：同一個人隔這麼久才放下一個（使用者 12/24：疊太多）
  pace: 1.18, // 鞋印隔幾格：原廠走路動畫 8 張走完 4.7 格（EntityRender.js:49 WALK_DIST_TO_MOTION 170.2 ÷ 每張 100），取四分之一輪
  hover: 0.1, // 圖的下緣離地超過幾格＝會飛的，沒有腳印（1,825 種怪量過：走地的最高 0.06、會飛的最低 0.14）
  sameMs: 300, windowMs: 340, burst: 4, togetherMs: 120, together: 3, waveMs: 500, fallMs: 250, queue: 64, // 同一隻 0.3 秒內只濺一次、全場 0.34 秒最多 4 次；0.12 秒內打中 3 隻以上＝一個大環
  wetS: 12, dryS: 45, // 衣服幾秒濕透、幾秒乾（沾沙同一組）
  live: Object.freeze({ step: 1.2, hit: 1.4 }), // 腳步、命中最久幾秒（最長的長相）
});
// 先關著，樣片使用者點頭、手機量過才換預設。網址 ?touch=new 開、?touch=old 關，記在這支裝置上（同 odin-glass.mjs leanChoice）。回 true＝裝
export function touchChoice(search = globalThis.location?.search ?? '', store = null) {
  let q = null; try { q = new URLSearchParams(search).get('touch'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store.setItem('g8l-touch', q); else q = store.getItem('g8l-touch'); } catch { /* 存不了：只照網址 */ }
  return q === 'new';
}

// ---- 身體的輪廓（水花落在上緣，所以不會浮在半空；下緣離地的是會飛的）
const COLS = 8, HALF = 160, tops = new Float32Array(HALF * 2);
// parts：[身體, 頭, 頭飾…]，每個 { spr, act }；action、turn：哪個動作、面向。回 [左緣, 右緣, 下緣, 8 格的上緣]（格，離站的位置；上緣 0＝那一格沒有圖）；圖還沒到回 null。
// 每一層放在哪照原廠：身體照自己、頭與頭飾掛在身體的錨點上（EntityRender.js:817）；35 點＝1 格、整張抬高 0.2 格（:402）。第幾列是上面照 odin-rbl-uploads.mjs stackLayers。
// frames：看幾格取平均（站著的波利一直彈，只看一格水花會老是浮著一截；玩家站著的那幾格是轉頭，只看第一格）。
export function outline(parts, action, turn, frames = 1) {
  let sum = null, n = 0; const most = Math.min(frames, parts[0].act.actions[(action * 8 + turn) % parts[0].act.actions.length]?.animations.length ?? 0);
  for (let k = 0; k < most; k++) { const box = scan(parts, action, turn, k); if (!box) continue; n++; if (sum) for (let i = 0; i < box.length; i++) sum[i] += box[i]; else sum = box; }
  return sum?.map(v => v / n) ?? null;
}
function scan(parts, action, turn, frame) {
  tops.fill(-Infinity); let ax = 0, ay = 0, lo = Infinity, hi = -Infinity, low = Infinity;
  for (const [i, { spr, act }] of parts.entries()) {
    const all = act.actions[(action * 8 + turn) % act.actions.length]?.animations, motion = all?.[frame % all.length]; if (!motion) continue;
    const own = motion.pos[0], ox = i && own ? ax - own.x : 0, oy = i && own ? ay - own.y : 0; if (!i && own) { ax = own.x; ay = own.y; }
    for (const l of motion.layers) {
      const f = l.index < 0 ? null : spr.frames[l.index + (l.spr_type === 1 ? spr.old_rgba_index : 0)]; if (!f?.data || l.color[3] < 0.5) continue;
      const w = f.width, h = f.height, wide = Math.abs(l.scale[0]), tall = Math.abs(l.scale[1]), flat = f.type !== 1, d = f.data, seen = (x, y) => (flat ? d[y * w + x] !== 0 : d[(y * w + x) * 4 + 3] > 127);
      for (let x = 0; x < w; x++) {
        let y = 0; while (y < h && !seen(x, y)) y++; if (y === h) continue; let b = h - 1; while (b > y && !seen(x, b)) b--;
        const at = l.pos[0] + ox + (l.is_mirror ? -1 : 1) * (x + 0.5 - w / 2) * wide, base = -(l.pos[1] + oy), k = Math.floor(at) + HALF; if (k < 0 || k >= HALF * 2) continue;
        tops[k] = Math.max(tops[k], base + (h / 2 - y) * tall); low = Math.min(low, base + (h / 2 - b - 1) * tall); lo = Math.min(lo, k); hi = Math.max(hi, k);
      }
    }
  }
  if (hi < lo) return null;
  const out = new Float32Array(3 + COLS), span = (hi - lo + 1) / COLS; out[0] = (lo - HALF) / 35; out[1] = (hi + 1 - HALF) / 35; out[2] = low / 35;
  for (let c = 0; c < COLS; c++) { let sum = 0, n = 0; for (let k = Math.floor(lo + c * span); k < lo + (c + 1) * span; k++) if (tops[k] > -Infinity) { sum += tops[k]; n++; } out[3 + c] = n ? Math.max(0.05, sum / n / 35 + 0.2) : 0; }
  return out;
}

const PLAYER = new Set([0, 9]), KINDS = new Set([0, 5, 6, 7, 8, 9, 10]); // 玩家、傭兵；玩家、怪、NPC、寵物、生命體、傭兵、精靈（同 odin-gfx.mjs SHADOW_TYPES；坐著的也算）
const SLIME = /(?:[rl]ing_?|drops|marin)\.act\s*$/i; // 波利那一家的檔名（poring、metaling、angeling、jejeling、drops、marin…）
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// 這個人留什麼腳印：玩家與傭兵是鞋印；波利類一跳一個圓印（一跳 1.47 格：10 張 × 25 ÷ 170.2）；其餘獸掌，大小照身體；會飛的沒有
export function soleOf(e, box) {
  if (PLAYER.has(e.objecttype)) return { kind: KIND.shoe, size: (e.xSize ?? 5) / 5, stride: TOUCH.pace, side: TOUCH.side };
  if (box[2] > TOUCH.hover) return null; const half = clamp((box[1] - box[0]) / 2, 0.25, 2);
  if (SLIME.test(e.files?.body?.act ?? '')) return { kind: KIND.round, size: half * 1.3, stride: 1.47, side: 0 };
  const size = clamp(0.6 + half * 0.55, 0.75, 1.7); return { kind: KIND.paw, size, stride: 0.3 + 0.4 * size, side: clamp(half * 0.36, 0.1, 0.45) };
}
// 名單、腳步、命中（沒有 WebGL，node 直接測）。world：{ each(fn) 場上每一個、hero()、get(編號)、seen(x, 高, z) 在不在畫面裡、body(e) 輪廓（outline 那 11 個數）或 null、
//   light(x, 高, z) 那裡的燈火多亮、look(x, z) 踩到的是什麼（LOOK，-1＝沒有反應）、wet() 地面濕不濕、pool(x, z) 水窪 0～1、
//   stamp(種類, x, z, 往前 x, z, 大小, 多深, 左右腳) 蓋一個腳印 }；時間一律毫秒（performance.now）
export function createTouch(world, on = { ...TOUCH.on }) {
  const T = TOUCH, people = [], spare = [], queue = [], later = [], last = new WeakMap(), at = new Float32Array(MAX.people * 4), body = new Float32Array(MAX.people * 12);
  const sheet = (max, width) => ({ a: new Float32Array(max * width * 4), n: 0, max, width: width * 4, dirty: false, ends: [] }), steps = sheet(MAX.steps, 2), hits = sheet(MAX.hits, 3), waves = sheet(MAX.waves, 3); // ends：每一筆什麼時候過期
  let picked = -Infinity, bodyDirty = true, told = [], waved = -Infinity, seed = 1, skill = null;
  function put(s, end, ...v) { // 滿了蓋掉最舊的
    if (s.n === s.max) { s.a.copyWithin(0, s.width); s.n--; s.ends.shift(); }
    s.a.set(v, s.n++ * s.width); s.ends.push(end); s.dirty = true;
  }
  function expire(s, t) { for (let i = s.n - 1; i >= 0; i--) if (t > s.ends[i]) { s.a.copyWithin(i * s.width, (i + 1) * s.width, s.n * s.width); s.n--; s.ends.splice(i, 1); s.dirty = true; } }
  const sec = t => (t / 1000) % 3600, dead = e => e.action === e.ACTION?.DIE;
  const fits = e => e?.position && !e.hideEntity && !e.culled && !e.gr2 && KINDS.has(e.objecttype) && e.job !== 45 && !(e.effectColor && e.effectColor[3] < 0.05) && (!e.remove_tick || dead(e));
  const person = e => people.find(p => p.e === e), soft = (x, z) => { const k = world.look(x, z); return k === LOOK.sand || k === LOOK.snow; };
  function join(e) { const p = spare.pop() ?? { box: new Float32Array(11) }; Object.assign(p, { e, w: 0, want: 1, x: e.position[0], z: e.position[1], gone: 0, trod: 0, foot: 1, stepAt: -Infinity, ringAt: -Infinity, slidAt: -Infinity, slid: 0, near: false, dead: dead(e), light: 0, known: null, sole: null }); p.box.fill(0); people.push(p); bodyDirty = true; }
  function pick(t) {
    const me = world.hero(), foe = me ? world.get(me.targetGID) : null, list = [], inView = e => world.seen(e.position[0] + 0.5, e.position[2], e.position[1] + 0.5);
    world.each(e => { if (e === me || e === foe || !fits(e) || (dead(e) && !person(e)) || !inView(e)) return; list.push([Math.hypot(e.position[0] - me.position[0], e.position[1] - me.position[1]) * (person(e) ? T.keep : 1), e]); });
    list.sort((a, b) => a[0] - b[0]); const want = new Set(list.slice(0, MAX.people - 2).map(x => x[1])), lead = [me, foe && foe !== me && fits(foe) && inView(foe) ? foe : null];
    for (const p of people) p.want = p.e === lead[1] || want.has(p.e) || (p.e === me && fits(me)) ? 1 : 0;
    for (const e of [...lead, ...want]) if (e && !person(e) && (people.length < MAX.people || drop())) join(e);
    lead.forEach((e, i) => { const k = people.findIndex(p => p.e === e); if (e && k > i) { const [p] = people.splice(k, 1); people.splice(i, 0, p); bodyDirty = true; } }); // 主角固定第 0 個、正在打的第 1 個（撞擊位給他們留的比較多）
    const near = new Set([me, foe, ...list.filter(x => x[1].walk?.total > 0).slice(0, T.walkers - 1).map(x => x[1])]);
    for (const p of people) {
      p.near = near.has(p.e); const b = world.body(p.e), l = world.light(p.x + 0.5, p.e.position[2] + 1, p.z + 0.5); if (Math.abs(l - p.light) > 0.02) { p.light = l; bodyDirty = true; }
      if (b && b !== p.known) { p.known = b; p.sole = soleOf(p.e, b); const kx = (p.e.xSize ?? 5) / 5, ky = (p.e.ySize ?? 5) / 5; for (let i = 0; i < 11; i++) p.box[i] = b[i] * (i < 2 ? kx : ky); bodyDirty = true; }
    }
    picked = t;
  }
  function drop() { const i = people.findIndex(p => !p.want && p.w <= 0); if (i < 0) return false; spare.push(people.splice(i, 1)[0]); bodyDirty = true; return true; }
  const top = p => Math.max(0.5, ...p.box.subarray(3)), half = p => Math.max(0.25, (p.box[1] - p.box[0]) / 2);
  const lookAt = (x, z) => (world.wet() ? LOOK.water : world.look(x, z));
  function walked(p, t) {
    const [x, z, h] = p.e.position, dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz); if (!d) return; p.x = x; p.z = z; if (d > T.jump) { p.gone = p.trod = 0; return; }
    if (!p.near || p.w < 0.5) return; const fx = dx / d, fz = dz / d, slid = p.e.isFastMoving === true || d > 0.6, s = p.sole; // slid：一格之內就移了這麼遠＝被擊退（clif_slide 直接換位置，MapEngine/Entity.js:455）
    if (slid) { if (t - p.slidAt > 300) p.slid = 0; p.slidAt = t; const was = p.slid; p.slid += d; if (on.print && s && was < 0.9 && p.slid >= 0.9 && soft(x + 0.5, z + 0.5)) world.stamp(KIND.drag, x + 0.5 - fx * 0.6, z + 0.5 - fz * 0.6, fx, fz, clamp(half(p) * 1.6, 0.8, 1.6), 0.5, 1); } else if (on.print && s) { // 走滿一步蓋一個，落在剛好走滿的那一點；左右腳輪流、鞋尖微微朝外
      for (p.trod += d; p.trod >= s.stride;) {
        p.trod -= s.stride; p.foot = -p.foot; const cx = x + 0.5 - fx * p.trod - fz * p.foot * s.side, cz = z + 0.5 - fz * p.trod + fx * p.foot * s.side, out = 0.1 * p.foot, c = Math.cos(out), n = Math.sin(out);
        if (soft(cx, cz)) world.stamp(s.kind, cx, cz, fx * c - fz * n, fz * c + fx * n, s.size, 1, p.foot);
      }
    }
    p.gone += d; if (!on.step || p.gone < T.stride || t - p.stepAt < T.stepMs) return; // 踩起來的水花、塵
    p.gone = 0; p.stepAt = t; p.lead = -(p.lead ?? 1); const cx = x + 0.5 - fz * p.lead * T.side, cz = z + 0.5 + fx * p.lead * T.side, look = lookAt(cx, cz); if (look < 0) return;
    const ring = look !== LOOK.water || t - p.ringAt >= T.ringMs; if (ring) p.ringAt = t; // 力道是負的＝這一步只濺水、不放圈
    put(steps, t + T.live.step * 1000, cx, h, cz, sec(t), fx, fz, (slid ? 1.5 : clamp(half(p) * 1.5, 0.7, 1.5)) * (ring ? 1 : -1), look + (look === LOOK.water ? Math.min(0.99, world.pool(cx, cz)) : 0));
  }
  // 命中：damage、at（performance.now 毫秒，可以是未來）、crit、from（出手的人，可能不知道）
  function strike(list, t) { // 同一瞬間的一批：打中三隻以上＝一個大環加幾處噴濺
    const targets = [...new Set(list.map(x => x.p))], first = list[0];
    if (targets.length >= T.together && first.t - waved >= T.waveMs) {
      waved = first.t; let cx = 0, cz = 0; for (const p of targets) { cx += p.x / targets.length; cz += p.z / targets.length; }
      const f = first.from?.position, home = f && Math.hypot(f[0] - cx, f[1] - cz) < 3 ? [f[0], f[1]] : [cx, cz], reach = clamp(0.6 + Math.max(...targets.map(p => Math.hypot(p.x - home[0], p.z - home[1]))), 1.5, 3.2), x = home[0] + 0.5, z = home[1] + 0.5, h = targets[0].e.position[2], look = lookAt(x, z);
      if (on.wave && look >= 0) put(waves, first.t + 700, x, h, z, sec(first.t), 0.4, reach, look ? 0.42 : 0.3, look ? 0.62 : 0.5, look, look ? 0.75 : 0.95, world.light(x, h + 0.5, z), seed++ % 997);
      if (on.print) later.push([first.t + 160, () => { for (let k = 0; k < 9; k++) { const a = k * 0.698 + 0.25 * Math.sin(k * 5.1 + seed), r = reach * (0.62 + 0.14 * Math.sin(k * 3.7 + seed)), px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r; if (soft(px, pz)) world.stamp(KIND.scour, px, pz, Math.cos(a), Math.sin(a), 0.85 + 0.25 * Math.sin(k * 2.3), 0.5, 1); } }]); // 沙被往外刮開：九道短的淺痕，沒有圈
    }
    list.sort((a, b) => b.rank - a.rank); let left = targets.length >= T.together ? 3 : T.burst;
    for (const h of list) {
      const { p } = h; if (!on.hit || left <= 0 || Math.abs(h.t - (last.get(p.e) ?? -Infinity)) < T.sameMs) continue; told = told.filter(x => h.t - x < T.windowMs); if (told.length >= T.burst && h.rank < 3) continue;
      const x = p.x + 0.5, z = p.z + 0.5, up = p.e.position[2], look = lookAt(x, z); if (look < 0) continue; let dx = 0, dz = 0; const f = h.from?.position; if (f) { const a = p.x - f[0], b = p.z - f[1], n = Math.hypot(a, b); if (n > 0.05) { dx = a / n; dz = b / n; } }
      last.set(p.e, h.t); told.push(h.t); left--; put(hits, h.t + T.live.hit * 1000, x, up, z, sec(h.t), dx, dz, h.power, look, top(p) * 0.55, half(p), p.light, seed++ % 997);
      if (h.crit && on.wave && look === LOOK.water) put(waves, h.t + 420, x, up, z, sec(h.t), 0.2, 0.9, 0.18, 0.4, look, 0.8, p.light, seed++ % 997);
    }
  }
  function fell(p, t) { // 倒下約 0.25 秒後身體落地
    const s = t + T.fallMs, x = p.x + 0.5, z = p.z + 0.5, up = p.e.position[2], look = lookAt(x, z), w = half(p);
    if (on.print && p.sole && soft(x, z)) later.push([s, () => world.stamp(KIND.pit, x, z, 1, 0, clamp(w * 0.85, 0.45, 1.3), 0.6, 1)]); if (look < 0) return;
    if (on.hit) put(hits, s + T.live.hit * 1000, x, up, z, sec(s), 0, 0, Math.min(1.5, 0.7 + w * 0.6), look + 0.5, 0.1, w, p.light, seed++ % 997);
    if (on.wave) put(waves, s + 600, x, up, z, sec(s), 0.25, Math.min(1.7, 0.5 + w), look ? 0.3 : 0.2, 0.5, look, look ? 0.55 : 0.8, p.light, seed++ % 997);
  }
  return {
    on, people, at, body, steps, hits, waves,
    get dirty() { return bodyDirty; }, sent() { bodyDirty = steps.dirty = hits.dirty = waves.dirty = false; }, resend() { bodyDirty = steps.dirty = hits.dirty = waves.dirty = true; },
    // 這一招是誰放的（EffectManager.spamSkillHit 緊接著就是 Damage.add，MapEngine/Entity.js:1683）
    cast(target, from) { skill = { target, from }; },
    // Damage.add：沒打中時給的是攻擊的人而且傷害是 0；補血、回魔也走這裡（呼叫端先濾掉）
    hit(damage, e, t, crit = false) {
      if (!(damage > 0) || !e || queue.length >= T.queue) return; const p = person(e); let from = skill?.target === e.GID ? world.get(skill.from) : null; skill = null; if (!p) return; const me = people[0]?.e;
      if (!from) { if (e !== me && me?.targetGID === e.GID) from = me; else { let best = Infinity; for (const q of people) if (q.e !== e && q.e.targetGID === e.GID) { const d = Math.hypot(q.x - p.x, q.z - p.z); if (d < best) { best = d; from = q.e; } } } }
      const mine = from === me, self = e === me; queue.push({ p, t, crit, from, power: (self ? 1.3 : mine ? 1 : 0.8) * (crit ? 1.4 : 1), rank: mine && crit ? 3 : mine ? 2 : self ? 1.5 : 0 });
    },
    step(t, dt) {
      const me = world.hero(); if (!me?.position) return; if (t - picked >= T.pickMs || people[0]?.e !== me) pick(t); let gone = false;
      for (let i = 0; i < people.length; i++) {
        const p = people[i], to = p.want && !p.dead && fits(p.e) ? 1 : 0; if (p.w !== to) p.w = to > p.w ? Math.min(1, p.w + dt * 1000 / T.fadeMs) : Math.max(0, p.w - dt * 1000 / T.fadeMs); gone ||= !p.want && p.w <= 0;
        walked(p, t); if (p.dead !== dead(p.e)) { p.dead = !p.dead; if (p.dead) fell(p, t); }
        at[i * 4] = p.x + 0.5; at[i * 4 + 1] = p.e.position[2]; at[i * 4 + 2] = p.z + 0.5; at[i * 4 + 3] = p.w;
      }
      if (gone) while (drop());
      if (bodyDirty) for (let i = 0; i < people.length; i++) { const p = people[i], o = i * 12; body[o] = p.box[0]; body[o + 1] = p.box[1]; body[o + 2] = p.light; body[o + 3] = half(p) * 0.62; for (let c = 0; c < COLS; c++) body[o + 4 + c] = p.box[3 + c]; }
      while (queue.length) { const h = queue.find(x => x.t - t <= 50); if (!h) break; const list = queue.filter(x => Math.abs(x.t - h.t) <= T.togetherMs && x.from === h.from); for (const x of list) queue.splice(queue.indexOf(x), 1); strike(list, t); }
      for (let i = later.length - 1; i >= 0; i--) if (t >= later[i][0]) later.splice(i, 1)[0][1]();
      if (steps.n) expire(steps, t); if (hits.n) expire(hits, t); if (waves.n) expire(waves, t);
    },
    clear() { people.length = queue.length = later.length = told.length = 0; for (const s of [steps, hits, waves]) { s.n = s.ends.length = 0; s.dirty = true; } picked = waved = -Infinity; bodyDirty = true; },
  };
}

// 出水花的機率（每一輪 0.3 秒）：雨量 0.35 毛毛雨 0.2、1 中雨 0.6、1.6 暴雨 1（中間直線）
export const crownChance = rain => (rain <= 0.02 ? 0 : Math.min(1, rain < 1 ? 0.2 + (rain - 0.35) * 0.615 : 0.6 + (rain - 1) * 0.667));

// gl、glState（odin-gfx trackGlState）、WebGL（Legacy Utils/WebGL.js）；EntityManager、Client、Camera、hero：Legacy 的物件；surface()：頭上最高面 { tex, grid }（odin-gfx-rain.mjs）；noise：雲與起伏雜訊；
// height(x, z)：地面多高（往上為正）；look(x, z)：那裡是什麼地（LOOK，-1＝沒有反應）
export function installTouch({ gl, glState, WebGL, EntityManager, EffectManager, Client, Camera, hero, surface, noise, height, light = () => 0, look = () => -1, pool = () => 0, now = () => performance.now() }) {
  const T = TOUCH, prog = WebGL.createShaderProgram.call(WebGL, gl, TOUCH_VS, TOUCH_FS), vao = gl.createVertexArray(), loc = {}, clip = new Float32Array(16), ends = new Int32Array(4), was = new Float32Array(8).fill(NaN), worn = [0, 0]; // ends：每一段畫到第幾片；was：上一次送的時段色、光的方向、高度圖；worn：衣服多濕、腳上沾多少沙
  for (const name of ['uMV', 'uP', 'uT', 'uV', 'uC', 'uF', 'uN', 'uAt', 'uBody', 'uStep', 'uHit', 'uWave', 'uTint', 'uSun', 'uGrid', 'uSurf', 'uNoise']) loc[name] = gl.getUniformLocation(prog, name);
  const prints = installPrints({ gl, glState, WebGL, height }), known = new Map(), looks = new WeakMap(); let isWet = false, tick = null, tickAt = 0, last = null, drawn = 0, flowX = 0, flowZ = 0;
  // 這個人現在這張圖的輪廓：同一組檔、動作、面向只掃一次（COMMON「算一次大家用」：同一種怪共用）
  function bodyOf(e) {
    const f = e.files, A = e.ACTION, a = e.action === A?.SIT || (e.action === A?.READYFIGHT && A.READYFIGHT > 0) ? e.action : 0, turn = ((Camera?.direction ?? 0) + e.direction + 8) % 8; if (!f?.body?.act) return null;
    let s = looks.get(e); if (!s) looks.set(e, s = { a: -1, turn: -1, names: ['', '', '', '', ''], box: null }); const pc = PLAYER.has(e.objecttype), parts = [f.body, pc ? f.head : null, pc && e.accessory > 0 ? f.accessory : null, pc && e.accessory2 > 0 ? f.accessory2 : null, pc && e.accessory3 > 0 ? f.accessory3 : null];
    let same = s.box !== null && s.a === a && s.turn === turn; parts.forEach((p, i) => { const n = p?.act ?? ''; if (s.names[i] !== n) { s.names[i] = n; same = false; } }); if (same) return s.box;
    s.a = a; s.turn = turn; const key = `${s.names.join('|')}|${a}|${turn}`; let box = known.get(key);
    if (!box) { const files = []; for (const p of parts) { if (!p?.act || !p.spr) continue; const act = Client.loadFile(p.act), spr = act && Client.loadFile(p.spr); if (!spr) return s.box; files.push({ spr, act }); } box = outline(files, a, turn, pc ? 1 : 8); if (!box) return s.box; known.set(key, box); }
    return s.box = box;
  }
  const seen = (x, up, z) => { const m = clip, w = m[3] * x - m[7] * up + m[11] * z + m[15]; if (w < 0.5) return false; const cx = (m[0] * x - m[4] * up + m[8] * z + m[12]) / w, cy = (m[1] * x - m[5] * up + m[9] * z + m[13]) / w; return Math.abs(cx) < 1.15 && cy > -1.4 && cy < 1.15; }; // 腳在畫面下緣外、身體在畫面裡的也算
  const logic = createTouch({ each: fn => EntityManager.forEach(fn), hero, get: id => (id ? EntityManager.get(id) : null), seen, body: bodyOf, light, look, pool, wet: () => isWet, stamp: prints.prints.stamp }), on = logic.on;
  if (EffectManager?.spamSkillHit) { const spam = EffectManager.spamSkillHit; EffectManager.spamSkillHit = function (id, target, at, from, ...rest) { logic.cast(target, from); return spam.call(this, id, target, at, from, ...rest); }; }
  const send = (l, s) => { if (s.dirty && s.n) gl.uniform4fv(l, s.a, 0, s.n * s.width); };
  return {
    on, logic, wear: () => worn,
    hit(damage, e, at, type, TYPE) { if (type && type & (TYPE.HEAL | TYPE.SP | TYPE.MISS)) return; logic.hit(damage, e, now() + (Math.min(3000, Math.max(0, at - tickAt)) || 0), Boolean(type & TYPE.CRIT)); },
    onMap() { logic.clear(); worn[0] = worn[1] = 0; prints.free(); last = null; tick = null; },
    contextRestored() { was.fill(NaN); logic.resend(); prints.lost(); },
    // 地面畫完之後：沙地、雪地的腳印（人物之前，人才會踩在上面）
    ground(view, proj, sun, fog) { if (on.print) { const n = Math.hypot(sun[0], sun[2]) || 1; prints.draw(view, proj, [sun[0] / n, sun[2] / n], fog?.exist && fog.use ? [fog.near, fog.far] : [1e6, 2e6], snowy()); } },
    // plan：{ tick, view, proj, rain, wet（地面多濕）, sand, wind: [x, z] 格/秒, gust 0～1, tint, sun: [x, y] 畫面上, share 平衡器給幾成, zoom }
    frame(plan) {
      drawn = 0; const t = now(), me = hero(), s = surface(); if (!me?.position || !s || !plan.view || !plan.proj) return 0; const { view: V, proj: P } = plan;
      if (plan.tick !== tick) { // 同一格畫好幾次（子畫面、漫畫小格、連畫）只換鏡頭
        tick = tickAt = plan.tick; const dt = last === null ? 0 : Math.min(0.25, (t - last) / 1000); last = t; isWet = plan.rain > 0.02 || plan.wet > 0.3;
        const soak = on.wet ? Math.min(1, plan.rain) : 0, dust = on.wet ? 0.45 * Math.min(1, plan.sand) : 0; worn[0] = soak > worn[0] ? Math.min(soak, worn[0] + dt / T.wetS) : Math.max(soak, worn[0] - dt / T.dryS); worn[1] = dust > worn[1] ? Math.min(dust, worn[1] + dt * 0.45 / T.wetS) : Math.max(dust, worn[1] - dt * 0.45 / T.dryS);
        for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) clip[c * 4 + r] = P[r] * V[c * 4] + P[4 + r] * V[c * 4 + 1] + P[8 + r] * V[c * 4 + 2] + P[12 + r] * V[c * 4 + 3];
        prints.prints.step(dt, plan.gust); logic.step(t, dt); flowX = (flowX + plan.wind[0] * dt) % 720; flowZ = (flowZ + plan.wind[1] * dt) % 720;
      }
      const n = logic.people.length, share = plan.share ?? 1, chance = on.crown ? crownChance(plan.rain) : 0, blow = on.sand && plan.sand > 0.02 ? Math.round(MAX.drift * plan.sand * (0.5 + 0.5 * share)) : 0; let q = 0;
      ends[0] = q += chance > 0 ? (Math.min(n, 2) * 4 + (n > 2 ? Math.min((n - 2) * 4, Math.round(40 * share)) : 0)) * PART.slot : 0;
      ends[1] = q += logic.steps.n * PART.step; ends[2] = q += logic.hits.n * PART.hit; ends[3] = q += logic.waves.n * PART.wave; q += blow; if (!q) return 0;
      const blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST), func = [...glState.blend], prev = glState.program, mask = glState.depthMask;
      gl.useProgram(prog); gl.bindVertexArray(vao); gl.uniformMatrix4fv(loc.uMV, false, V); gl.uniformMatrix4fv(loc.uP, false, P);
      gl.uniform4f(loc.uT, (t / 1000) % 3600, plan.wind[0], plan.wind[1], chance); gl.uniform4f(loc.uV, gl.canvas.width, gl.canvas.height, plan.zoom, n); gl.uniform4f(loc.uC, me.position[0] + 0.5, me.position[1] + 0.5, me.position[2], 0.75);
      gl.uniform4f(loc.uF, flowX, flowZ, plan.gust, LOOK.sand); gl.uniform4i(loc.uN, ends[0], ends[1], ends[2], ends[3]); if (n) gl.uniform4fv(loc.uAt, logic.at, 0, n * 4);
      if (logic.dirty && n) gl.uniform4fv(loc.uBody, logic.body, 0, n * 12); send(loc.uStep, logic.steps); send(loc.uHit, logic.hits); send(loc.uWave, logic.waves); logic.sent();
      const { tint, sun } = plan; if (was[0] !== Math.fround(tint[0]) || was[1] !== Math.fround(tint[1]) || was[2] !== Math.fround(tint[2])) { was[0] = tint[0]; was[1] = tint[1]; was[2] = tint[2]; gl.uniform3f(loc.uTint, tint[0], tint[1], tint[2]); }
      if (was[3] !== Math.fround(sun[0]) || was[4] !== Math.fround(sun[1])) { was[3] = sun[0]; was[4] = sun[1]; gl.uniform2f(loc.uSun, sun[0], sun[1]); }
      if (was[5] !== s.grid[0] || was[6] !== s.grid[1]) { was[5] = s.grid[0]; was[6] = s.grid[1]; gl.uniform2i(loc.uGrid, s.grid[0], s.grid[1]); gl.uniform1i(loc.uSurf, 10); gl.uniform1i(loc.uNoise, 11); }
      gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, s.tex); gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, noise); gl.activeTexture(gl.TEXTURE0);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.drawArrays(gl.TRIANGLES, 0, q * 6); drawn = q;
      gl.bindVertexArray(null); gl.blendFuncSeparate(...func); gl.useProgram(prev); gl.depthMask(mask); if (!depth) gl.disable(gl.DEPTH_TEST); if (!blend) gl.disable(gl.BLEND);
      return drawn;
    },
    diagnostics: () => ({ people: logic.people.length, steps: logic.steps.n, hits: logic.hits.n, waves: logic.waves.n, quads: drawn, prints: prints.drawn, outlines: known.size }),
  };
  function snowy() { const e = hero(); return Boolean(e?.position) && look(e.position[0] + 0.5, e.position[1] + 0.5) === LOOK.snow; }
}
