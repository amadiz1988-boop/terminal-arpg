// G8L-211 雨、風沙、腳下的地碰得到人（使用者 12/24：「那個雨目前跟我們的主角沒有互動…沙漠…類似的物理互動…最低的效能消耗，然後最高的品質」）。
// 每格把「場上最多 24 個人站哪、圖的上緣長怎樣」「誰剛踩下一步」「剛才打中誰」三張小表交給顯示晶片，水花、沙塵、草屑自己算該從誰身上、往哪邊濺；怪再多都是這些。
//   名單 0.25 秒重挑一次；上緣每張動作圖只掃一次（之後查表）；腳步、命中、環有新的或過期才重送；每格只送 24 個位置。沒有東西要畫就不畫。
// 原廠對照：雨只落在地面（vendor/rbl/Renderer/Effects/RainWeather.js:718 Altitude.getCellHeight），沙、煙是固定動畫（DB/Effects/EffectTable.js），都不看人；伺服器端 rAthena 不管畫面。
//   業界：頭肩的水花直接在輪廓上放（Lagarde「Water drop 2a」Remember Me）、只做固定長度的短命事件（對馬戰鬼）。來源與授權見 g211-weather-touch/RESEARCH.md；這裡沒有搬別人的程式。
import { LOOK, MAX, PART, TOUCH_FS, TOUCH_VS } from './odin-gfx-touch-glsl.mjs';
import { TRAIL, installTrail } from './odin-gfx-trail.mjs';

export const TOUCH = Object.freeze({
  // 每一項各自的開關（1 開、0 關）：crown 頭肩水花、mist 水霧邊、step 腳步、hit 命中與倒地、wave 水圈沙浪、wet 衣服變濕沾沙、sand 沙搬進世界、ribbon 沙繞身、trail 沙地雪地的痕跡（odin-gfx-trail.mjs）
  on: Object.freeze({ crown: 1, mist: 1, step: 1, hit: 1, wave: 1, wet: 1, sand: 1, ribbon: 1, trail: 1 }),
  pickMs: 250, fadeMs: 200, keep: 0.8, // 多久重挑一次名單、淡入淡出多久、已在名單裡的距離打幾折（差不多遠的兩隻不會來回換）
  walkers: 6, stride: 0.8, drag: 0.35, stepMs: 190, jump: 2.6, side: 0.12, // 踩水花的規則學 Environment+（wet-weather.js：走滿一步而且隔 0.19 秒、一次跳太遠是瞬移不算）；drag：被擊退時改短成拖痕
  sameMs: 300, windowMs: 340, burst: 4, togetherMs: 120, together: 3, waveMs: 500, fallMs: 250, queue: 64, // 同一隻 0.3 秒內只濺一次、全場 0.34 秒最多 4 次；0.12 秒內打中 3 隻以上＝一個大環
  wetS: 12, dryS: 45, // 衣服幾秒濕透、幾秒乾（沾沙同一組）
  live: Object.freeze({ step: 1.2, hit: 1.4 }), // 腳步、命中最久幾秒（最長的長相）
  cone: 0.2, // 出水花的機率：雨量 1（中雨）0.6、1.6（暴雨）1、毛毛雨 0.2
});
// 先關著，樣片使用者點頭、手機量過才換預設。網址 ?touch=new 開、?touch=old 關，記在這支裝置上（同 odin-glass.mjs leanChoice）。回 true＝裝
export function touchChoice(search = globalThis.location?.search ?? '', store = null) {
  let q = null; try { q = new URLSearchParams(search).get('touch'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store.setItem('g8l-touch', q); else q = store.getItem('g8l-touch'); } catch { /* 存不了：只照網址 */ }
  return q === 'new';
}

// ---- 身體的上緣（水花落在這上面，所以不會浮在半空）
const COLS = 8, HALF = 160, tops = new Float32Array(HALF * 2);
// parts：[身體, 頭, 頭飾…]，每個 { spr, act }；action、turn：哪個動作、面向。回 [左緣, 右緣, 8 格的高度]（格，離站的位置；0＝那一格沒有圖）；圖還沒到回 null。
// 每一層放在哪照原廠：身體照自己、頭與頭飾掛在身體的錨點上（EntityRender.js:817）；35 點＝1 格、整張抬高 0.2 格（:402）。第幾列是上面照 odin-rbl-uploads.mjs stackLayers。
// frames：看幾格取平均（站著的波利一直彈，只看一格水花會老是浮著一截；玩家站著的那幾格是轉頭，只看第一格）。
export function outline(parts, action, turn, frames = 1) {
  let sum = null, n = 0; const most = Math.min(frames, parts[0].act.actions[(action * 8 + turn) % parts[0].act.actions.length]?.animations.length ?? 0);
  for (let k = 0; k < most; k++) { const box = scan(parts, action, turn, k); if (!box) continue; n++; if (sum) for (let i = 0; i < box.length; i++) sum[i] += box[i]; else sum = box; }
  return sum?.map(v => v / n) ?? null;
}
function scan(parts, action, turn, frame) {
  tops.fill(-Infinity); let ax = 0, ay = 0, lo = Infinity, hi = -Infinity;
  for (const [i, { spr, act }] of parts.entries()) {
    const all = act.actions[(action * 8 + turn) % act.actions.length]?.animations, motion = all?.[frame % all.length]; if (!motion) continue;
    const own = motion.pos[0], ox = i && own ? ax - own.x : 0, oy = i && own ? ay - own.y : 0; if (!i && own) { ax = own.x; ay = own.y; }
    for (const l of motion.layers) {
      const f = l.index < 0 ? null : spr.frames[l.index + (l.spr_type === 1 ? spr.old_rgba_index : 0)]; if (!f?.data || l.color[3] < 0.5) continue;
      const w = f.width, h = f.height, wide = Math.abs(l.scale[0]), tall = Math.abs(l.scale[1]), flat = f.type !== 1, d = f.data;
      for (let x = 0; x < w; x++) {
        let y = 0; while (y < h && !(flat ? d[y * w + x] : d[(y * w + x) * 4 + 3] > 127)) y++; if (y === h) continue;
        const at = l.pos[0] + ox + (l.is_mirror ? -1 : 1) * (x + 0.5 - w / 2) * wide, up = -(l.pos[1] + oy) + (h / 2 - y) * tall, k = Math.floor(at) + HALF; if (k < 0 || k >= HALF * 2) continue;
        if (up > tops[k]) tops[k] = up; lo = Math.min(lo, k); hi = Math.max(hi, k);
      }
    }
  }
  if (hi < lo) return null;
  const out = new Float32Array(2 + COLS), span = (hi - lo + 1) / COLS; out[0] = (lo - HALF) / 35; out[1] = (hi + 1 - HALF) / 35;
  for (let c = 0; c < COLS; c++) { let sum = 0, n = 0; for (let k = Math.floor(lo + c * span); k < lo + (c + 1) * span; k++) if (tops[k] > -Infinity) { sum += tops[k]; n++; } out[2 + c] = n ? Math.max(0.05, sum / n / 35 + 0.2) : 0; }
  return out;
}

const KINDS = new Set([0, 5, 6, 7, 8, 9, 10]); // 玩家、怪、NPC、寵物、生命體、傭兵、精靈（同 odin-gfx.mjs SHADOW_TYPES；坐著的也算）
// 名單、腳步、命中（沒有 WebGL，node 直接測）。world：{ each(fn) 場上每一個、hero()、get(編號)、seen(x, 高, z) 在不在畫面裡、body(e) 上緣（outline 那 10 個數）或 null、
//   light(x, 高, z) 那裡的燈火多亮、look(x, z) 踩到的是什麼（LOOK）、pool(x, z) 水窪 0～1 }；時間一律毫秒（performance.now）
export function createTouch(world, on = { ...TOUCH.on }) {
  const T = TOUCH, people = [], spare = [], queue = [], last = new WeakMap(), at = new Float32Array(MAX.people * 4), body = new Float32Array(MAX.people * 12);
  const sheet = (max, width) => ({ a: new Float32Array(max * width * 4), n: 0, max, width: width * 4, dirty: false }), steps = sheet(MAX.steps, 2), hits = sheet(MAX.hits, 3), waves = sheet(MAX.waves, 3);
  let picked = -Infinity, bodyDirty = true, told = [], waved = -Infinity, seed = 1, skill = null, onMark = null;
  const until = new Map([[steps, []], [hits, []], [waves, []]]); // 每一筆什麼時候過期
  function put(s, end, ...v) { // 滿了蓋掉最舊的
    const ends = until.get(s); if (s.n === s.max) { s.a.copyWithin(0, s.width); s.n--; ends.shift(); }
    s.a.set(v, s.n++ * s.width); ends.push(end); s.dirty = true;
  }
  function expire(s, t) { const ends = until.get(s); for (let i = ends.length - 1; i >= 0; i--) if (t > ends[i]) { s.a.copyWithin(i * s.width, (i + 1) * s.width, s.n * s.width); s.n--; ends.splice(i, 1); s.dirty = true; } }
  const sec = t => (t / 1000) % 3600;
  const fits = e => e?.position && !e.hideEntity && !e.culled && !e.gr2 && KINDS.has(e.objecttype) && e.job !== 45 && !(e.effectColor && e.effectColor[3] < 0.05) && (!e.remove_tick || e.action === e.ACTION?.DIE);
  const person = e => people.find(p => p.e === e);
  function join(e) { const p = spare.pop() ?? { box: new Float32Array(10) }; Object.assign(p, { e, w: 0, want: 1, x: e.position[0], z: e.position[1], gone: 0, foot: 1, stepAt: -Infinity, near: false, dead: e.action === e.ACTION?.DIE, light: 0, known: null }); p.box.fill(0); people.push(p); bodyDirty = true; return p; }
  function pick(t) {
    const me = world.hero(), foe = me ? world.get(me.targetGID) : null, list = [];
    world.each(e => { if (e === me || e === foe || !fits(e) || (e.action === e.ACTION?.DIE && !person(e))) return; const d = Math.hypot(e.position[0] - me.position[0], e.position[1] - me.position[1]); if (world.seen(e.position[0] + 0.5, e.position[2], e.position[1] + 0.5)) list.push([d * (person(e) ? T.keep : 1), e]); });
    list.sort((a, b) => a[0] - b[0]); const want = new Set(list.slice(0, MAX.people - 2).map(x => x[1])), lead = [me, foe && foe !== me && fits(foe) && world.seen(foe.position[0] + 0.5, foe.position[2], foe.position[1] + 0.5) ? foe : null];
    for (const p of people) p.want = p.e === lead[1] || want.has(p.e) || (p.e === me && fits(me)) ? 1 : 0;
    for (const e of [...lead, ...want]) if (e && (people.length < MAX.people || drop()) && !person(e)) join(e);
    // 主角固定第 0 個、正在打的第 1 個（水霧、流線、撞擊位給他們留的比較多）
    lead.forEach((e, i) => { const k = people.findIndex(p => p.e === e); if (e && k > i) { const [p] = people.splice(k, 1); people.splice(i, 0, p); bodyDirty = true; } });
    const near = new Set([me, ...list.filter(x => x[1].walk?.total > 0).slice(0, T.walkers - 1).map(x => x[1])]); if (foe) near.add(foe);
    for (const p of people) { p.near = near.has(p.e); const b = world.body(p.e), l = world.light(p.x + 0.5, p.e.position[2] + 1, p.z + 0.5); if (Math.abs(l - p.light) > 0.02) { p.light = l; bodyDirty = true; } if (b && b !== p.known) { p.known = b; const kx = (p.e.xSize ?? 5) / 5, ky = (p.e.ySize ?? 5) / 5; for (let i = 0; i < 10; i++) p.box[i] = b[i] * (i < 2 ? kx : ky); bodyDirty = true; } }
    picked = t;
  }
  function drop() { const i = people.findIndex(p => !p.want && p.w <= 0); if (i < 0) return false; spare.push(people.splice(i, 1)[0]); bodyDirty = true; return true; }
  const top = p => Math.max(0.5, ...p.box.subarray(2)), half = p => Math.max(0.25, (p.box[1] - p.box[0]) / 2);
  const lookAt = (x, z) => (world.wet() ? LOOK.water : world.look(x, z));
  function walked(p, t) { // 走滿一步記一格；左右腳輪流
    const [x, z, h] = p.e.position, dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz); p.x = x; p.z = z;
    if (d > T.jump) { p.gone = 0; return; } p.gone += d; const slid = p.e.isFastMoving === true || d > 0.6; // 一格之內就移了這麼遠：擊退（clif_slide 是直接換位置，MapEngine/Entity.js:455）
    if (!(on.step && p.near && d > 0 && p.w > 0.5) || p.gone < (slid ? T.drag : T.stride) || t - p.stepAt < (slid ? 40 : T.stepMs)) return;
    p.gone = 0; p.stepAt = t; p.foot = -p.foot; const fx = dx / d, fz = dz / d, cx = x + 0.5 - fz * p.foot * T.side, cz = z + 0.5 + fx * p.foot * T.side, look = lookAt(cx, cz), size = Math.min(1.5, Math.max(0.7, half(p) * 1.5));
    if (look >= 0) put(steps, t + T.live.step * 1000, cx, h, cz, sec(t), fx, fz, slid ? 1.5 : size, look + (look === LOOK.water ? Math.min(0.99, world.pool(cx, cz)) : 0));
    onMark?.('step', { x: x + 0.5, z: z + 0.5, fx, fz, size, side: p.foot * T.side, slid, p }, t);
  }
  // 命中：damage、at（performance.now 毫秒，可以是未來）、crit、from（出手的人，可能不知道）
  const early = (t, x) => x.t - t <= 50;
  function strike(list, t) { // 同一瞬間的一批：打中三隻以上＝一個大環加幾處噴濺
    const targets = [...new Set(list.map(x => x.p))], first = list[0], me = people[0];
    if (on.wave && targets.length >= T.together && first.t - waved >= T.waveMs) {
      waved = first.t; let cx = 0, cz = 0; for (const p of targets) { cx += p.x / targets.length; cz += p.z / targets.length; }
      const f = first.from?.position, home = f && Math.hypot(f[0] - cx, f[1] - cz) < 3 ? [f[0], f[1]] : [cx, cz], reach = Math.min(3.2, Math.max(1.5, 0.6 + Math.max(...targets.map(p => Math.hypot(p.x - home[0], p.z - home[1]))))), x = home[0] + 0.5, z = home[1] + 0.5, look = lookAt(x, z);
      if (look >= 0) put(waves, first.t + 700, x, targets[0].e.position[2], z, sec(first.t), 0.4, reach, look ? 0.42 : 0.3, look ? 0.62 : 0.5, look, look ? 0.75 : 0.95, world.light(x, targets[0].e.position[2] + 0.5, z), seed++ % 997);
      onMark?.('wave', { x, z, reach }, first.t); for (const p of targets) if (list.filter(x => x.p === p && x.shown).length === 0) { const h = list.find(x => x.p === p); h.power *= 0.75; }
    }
    list.sort((a, b) => b.rank - a.rank); let left = targets.length >= T.together ? 3 : T.burst;
    for (const h of list) {
      const { p } = h; if (!on.hit || left <= 0 || Math.abs(h.t - (last.get(p.e) ?? -Infinity)) < T.sameMs) continue; told = told.filter(x => h.t - x < T.windowMs); if (told.length >= T.burst && h.rank < 3) continue;
      const x = p.x + 0.5, z = p.z + 0.5, up = p.e.position[2], look = lookAt(x, z); if (look < 0) continue; let dx = 0, dz = 0; const f = h.from?.position; if (f) { const a = p.x - f[0], b = p.z - f[1], n = Math.hypot(a, b); if (n > 0.05) { dx = a / n; dz = b / n; } }
      last.set(p.e, h.t); told.push(h.t); left--; put(hits, h.t + T.live.hit * 1000, x, up, z, sec(h.t), dx, dz, h.power, look, top(p) * 0.55, half(p), p.light, seed++ % 997);
      if (h.crit && on.wave && look === 0) put(waves, h.t + 420, x, up, z, sec(h.t), 0.2, 0.9, 0.18, 0.4, look, 0.8, p.light, seed++ % 997);
      if (p === me || h.from === me?.e) onMark?.('fight', { p, dx, dz }, h.t);
    }
  }
  function fell(p, t) { // 倒下約 0.25 秒後身體落地
    const s = t + T.fallMs, x = p.x + 0.5, z = p.z + 0.5, up = p.e.position[2], look = lookAt(x, z), w = half(p); onMark?.('fall', { x, z, r: w }, s); if (look < 0) return;
    if (on.hit) put(hits, s + T.live.hit * 1000, x, up, z, sec(s), 0, 0, Math.min(1.5, 0.7 + w * 0.6), look + 0.5, 0.1, w, p.light, seed++ % 997);
    if (on.wave) put(waves, s + 600, x, up, z, sec(s), 0.25, Math.min(1.7, 0.5 + w), look ? 0.3 : 0.2, 0.5, look, look ? 0.55 : 0.8, p.light, seed++ % 997);
  }
  return {
    on, people, at, body, steps, hits, waves,
    get dirty() { return bodyDirty; }, sent() { bodyDirty = steps.dirty = hits.dirty = waves.dirty = false; }, resend() { bodyDirty = steps.dirty = hits.dirty = waves.dirty = true; },
    set mark(fn) { onMark = fn; },
    // 這一招是誰放的（EffectManager.spamSkillHit 緊接著就是 Damage.add，MapEngine/Entity.js:1683）
    cast(target, from) { skill = { target, from }; },
    // Damage.add：沒打中時給的是攻擊的人而且傷害是 0；補血、回魔也走這裡（呼叫端先濾掉）
    hit(damage, e, t, crit = false) {
      if (!(damage > 0) || !e || queue.length >= T.queue) return; const p = person(e); let from = skill?.target === e.GID ? world.get(skill.from) : null; skill = null; if (!p) return; const me = people[0]?.e;
      if (!from) { if (e !== me && me?.targetGID === e.GID) from = me; else { let best = Infinity; for (const q of people) if (q.e !== e && q.e.targetGID === e.GID) { const d = Math.hypot(q.x - p.x, q.z - p.z); if (d < best) { best = d; from = q.e; } } } }
      const mine = from === me, self = e === me; queue.push({ p, t, crit, from, power: (self ? 1.3 : mine ? 1 : 0.8) * (crit ? 1.4 : 1), rank: mine && crit ? 3 : mine ? 2 : self ? 1.5 : 0 });
    },
    step(t, dt) {
      const me = world.hero(); if (!me?.position) return; if (t - picked >= T.pickMs || people[0]?.e !== me) pick(t);
      for (let i = 0; i < people.length; i++) {
        const p = people[i], to = p.want && !p.dead && fits(p.e) ? 1 : 0; if (p.w !== to) p.w = to > p.w ? Math.min(1, p.w + dt * 1000 / T.fadeMs) : Math.max(0, p.w - dt * 1000 / T.fadeMs);
        walked(p, t); if (!p.dead && p.e.action === p.e.ACTION?.DIE) { p.dead = true; fell(p, t); } else if (p.dead && p.e.action !== p.e.ACTION?.DIE) p.dead = false;
        at[i * 4] = p.x + 0.5; at[i * 4 + 1] = p.e.position[2]; at[i * 4 + 2] = p.z + 0.5; at[i * 4 + 3] = p.w;
      }
      while (people.some(p => !p.want && p.w <= 0) && drop());
      if (bodyDirty) people.forEach((p, i) => { const o = i * 12; body[o] = p.box[0]; body[o + 1] = p.box[1]; body[o + 2] = p.light; body[o + 3] = half(p) * 0.62; body.set(p.box.subarray(2), o + 4); });
      for (;;) { const h = queue.find(x => early(t, x)); if (!h) break; const list = queue.filter(x => Math.abs(x.t - h.t) <= T.togetherMs && x.from === h.from); for (const x of list) queue.splice(queue.indexOf(x), 1); strike(list, t); }
      for (const s of [steps, hits, waves]) if (s.n) expire(s, t);
    },
    clear() { people.length = queue.length = 0; for (const s of [steps, hits, waves]) { s.n = 0; until.get(s).length = 0; s.dirty = true; } picked = waved = -Infinity; told = []; bodyDirty = true; },
  };
}

// 出水花的機率（每一輪 0.3 秒）：雨量 0.35 毛毛雨 0.2、1 中雨 0.6、1.6 暴雨 1（中間直線）
export const crownChance = rain => (rain <= 0.02 ? 0 : Math.min(1, rain < 1 ? 0.2 + (rain - 0.35) * 0.615 : 0.6 + (rain - 1) * 0.667));

// gl、glState（odin-gfx trackGlState）、WebGL（Legacy Utils/WebGL.js）；EntityManager、Client、Camera、hero：Legacy 的物件；surface()：頭上最高面 { tex, grid }（odin-gfx-rain.mjs）；noise：雲與起伏雜訊
export function installTouch({ gl, glState, WebGL, EntityManager, EffectManager, Client, Camera, hero, surface, noise, light = () => 0, look = () => -1, pool = () => 0, now = () => performance.now() }) {
  const T = TOUCH, prog = WebGL.createShaderProgram.call(WebGL, gl, TOUCH_VS, TOUCH_FS), vao = gl.createVertexArray(), loc = new Map(), U = name => { if (!loc.has(name)) loc.set(name, gl.getUniformLocation(prog, name)); return loc.get(name); };
  const known = new Map(), clip = new Float32Array(16); let isWet = false, tick = null, tickAt = 0, last = null, drawn = 0, was = '', flow = [0, 0], fresh = true; const worn = [0, 0]; // worn：衣服多濕、腳上沾多少沙
  // 這個人現在這張圖的上緣：同一組檔、動作、面向只掃一次（COMMON「算一次大家用」：同一種怪共用）
  const looks = new WeakMap();
  function bodyOf(e) {
    const f = e.files, A = e.ACTION, a = e.action === A?.SIT || (e.action === A?.READYFIGHT && A.READYFIGHT > 0) ? e.action : 0, turn = ((Camera?.direction ?? 0) + e.direction + 8) % 8; if (!f?.body?.act) return null;
    let s = looks.get(e); if (!s) looks.set(e, s = { a: -1, turn: -1, names: ['', '', '', '', ''], box: null }); const pc = e.objecttype === 0 || e.objecttype === 9, parts = [f.body, pc ? f.head : null, pc && e.accessory > 0 ? f.accessory : null, pc && e.accessory2 > 0 ? f.accessory2 : null, pc && e.accessory3 > 0 ? f.accessory3 : null];
    let same = s.box !== null && s.a === a && s.turn === turn; parts.forEach((p, i) => { const n = p?.act ?? ''; if (s.names[i] !== n) { s.names[i] = n; same = false; } }); if (same) return s.box;
    s.a = a; s.turn = turn; const key = `${s.names.join('|')}|${a}|${turn}`; let box = known.get(key);
    if (!box) { const files = []; for (const p of parts) { if (!p?.act || !p.spr) continue; const act = Client.loadFile(p.act), spr = act && Client.loadFile(p.spr); if (!spr) return s.box; files.push({ spr, act }); } box = outline(files, a, turn, pc ? 1 : 8); if (!box) return s.box; known.set(key, box); }
    return s.box = box;
  }
  const seen = (x, up, z) => { const m = clip, w = m[3] * x - m[7] * up + m[11] * z + m[15]; if (w < 0.5) return false; const cx = (m[0] * x - m[4] * up + m[8] * z + m[12]) / w, cy = (m[1] * x - m[5] * up + m[9] * z + m[13]) / w; return Math.abs(cx) < 1.15 && cy > -1.4 && cy < 1.15; }; // 腳在畫面下緣外、身體在畫面裡的也算
  const logic = createTouch({ each: fn => EntityManager.forEach(fn), hero, get: id => (id ? EntityManager.get(id) : null), seen, body: bodyOf, light, look, pool, wet: () => isWet });
  if (EffectManager?.spamSkillHit) { const spam = EffectManager.spamSkillHit; EffectManager.spamSkillHit = function (id, target, at, from, ...rest) { logic.cast(target, from); return spam.call(this, id, target, at, from, ...rest); }; }
  // 痕跡：踩到沙地、雪地才留；倒地、範圍技等身體落地、環推出去那一刻
  const marks = installTrail({ gl, unit: 12 }), soft = (x, z) => { const k = look(x, z); return k === LOOK.sand || k === LOOK.snow; }, due = []; let turn = 0;
  logic.mark = (kind, d, at) => {
    if (!logic.on.trail) return; const M = marks.trail;
    if (kind === 'step') { const p = d.p, near = p.mx !== undefined && Math.hypot(d.x - p.mx, d.z - p.mz) < 2.2, [ax, az] = near ? [p.mx, p.mz] : [d.x - d.fx * 0.2, d.z - d.fz * 0.2]; p.mx = d.x; p.mz = d.z; if (soft(d.x, d.z)) { if (d.slid) M.drag(ax, az, d.x, d.z, d.size); else M.walk(ax, az, d.x, d.z, d.size, d.side); } return; }
    if (due.length < 24) due.push([at + (kind === 'wave' ? 180 : 0), () => {
      if (kind === 'fall' && soft(d.x, d.z)) M.pit(d.x, d.z, Math.min(1.3, 0.3 + d.r * 0.75)); else if (kind === 'wave' && soft(d.x, d.z)) M.ring(d.x, d.z, d.reach);
      else if (kind === 'fight') for (const [x, z] of [[d.p.x + 0.5, d.p.z + 0.5], [d.p.x + 0.5 - d.dx * 0.8, d.p.z + 0.5 - d.dz * 0.8]]) { turn += 2.4; const r = 0.16 + 0.12 * Math.sin(turn * 3.1); if (soft(x, z)) M.scuff(x + Math.cos(turn) * r, z + Math.sin(turn) * r, turn * 1.7, 1); }
    }]);
  };
  const send = (name, s) => { if (s.dirty && s.n) gl.uniform4fv(U(name), s.a, 0, s.n * s.width); };
  return {
    on: logic.on, logic,
    hit(damage, e, at, type, TYPE) { if (type && type & (TYPE.HEAL | TYPE.SP | TYPE.MISS)) return; logic.hit(damage, e, now() + (Math.min(3000, Math.max(0, at - tickAt)) || 0), Boolean(type & TYPE.CRIT)); },
    wear: () => worn,
    onMap() { logic.clear(); worn[0] = worn[1] = 0; marks.free(); due.length = 0; last = null; tick = null; },
    contextRestored() { fresh = true; was = ''; logic.resend(); marks.lost(); },
    // 地面要用的痕跡圖（畫地面之前叫）：沒有痕跡回 null
    ground() { if (!logic.on.trail || !marks.ready()) return null; const M = marks.trail; return [1 / TRAIL.cells, M.now, TRAIL.tick / TRAIL.life, ...M.center]; },
    // plan＝null 不畫。plan：{ tick, view, proj, rain, wet（地面多濕）, sand, wind: [x, z] 格/秒, gust 0～1, tint, sun: [x, y] 畫面上, share 平衡器給幾成, zoom }
    frame(plan) {
      drawn = 0; if (!plan?.view || !plan.proj) return 0; const t = now(), me = hero(), s = surface(); if (!me?.position || !s) return 0;
      if (plan.tick !== tick) { // 同一格畫好幾次（子畫面、漫畫小格、連畫）只換鏡頭
        tick = plan.tick; tickAt = plan.tick; const dt = last === null ? 0 : Math.min(0.25, (t - last) / 1000); last = t; isWet = plan.rain > 0.02 || plan.wet > 0.3;
        const soak = logic.on.wet ? Math.min(1, plan.rain) : 0, dust = logic.on.wet ? 0.45 * Math.min(1, plan.sand) : 0; worn[0] = soak > worn[0] ? Math.min(soak, worn[0] + dt / T.wetS) : Math.max(soak, worn[0] - dt / T.dryS); worn[1] = dust > worn[1] ? Math.min(dust, worn[1] + dt * 0.45 / T.wetS) : Math.max(dust, worn[1] - dt * 0.45 / T.dryS);
        const P = plan.proj, V = plan.view; for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) clip[c * 4 + r] = P[r] * V[c * 4] + P[4 + r] * V[c * 4 + 1] + P[8 + r] * V[c * 4 + 2] + P[12 + r] * V[c * 4 + 3];
        logic.step(t, dt); if (logic.on.trail) { marks.trail.step(dt, plan.gust, me.position[0] + 0.5, me.position[1] + 0.5); for (let i = due.length - 1; i >= 0; i--) if (t >= due[i][0]) due.splice(i, 1)[0][1](); } flow = [(flow[0] + plan.wind[0] * dt) % 720, (flow[1] + plan.wind[1] * dt) % 720];
      }
      const on = logic.on, n = logic.people.length, share = plan.share ?? 1, chance = on.crown ? crownChance(plan.rain) : 0, blow = on.sand && plan.sand > 0.02, q = [];
      q.push(chance > 0 ? (Math.min(n, 2) * 4 + (n > 2 ? Math.min((n - 2) * 4, Math.round(40 * share)) : 0)) * PART.slot : 0); q.push(q[0] + (on.mist && plan.rain >= 0.6 && share >= 1 ? Math.min(n, 2) * PART.mist : 0));
      q.push(q[1] + logic.steps.n * PART.step); q.push(q[2] + logic.hits.n * PART.hit); q.push(q[3] + logic.waves.n * PART.wave); q.push(q[4] + (blow && on.ribbon ? Math.round(MAX.ribbons * (0.55 + 0.45 * share)) * PART.ribbon : 0)); q.push(q[5] + (blow ? Math.round(MAX.drift * plan.sand * (0.5 + 0.5 * share)) : 0));
      if (!q[6]) return 0;
      const cw = gl.canvas.width, ch = gl.canvas.height, blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST), func = [...glState.blend], prev = glState.program, mask = glState.depthMask;
      gl.useProgram(prog); gl.bindVertexArray(vao); gl.uniformMatrix4fv(U('uMV'), false, plan.view); gl.uniformMatrix4fv(U('uP'), false, plan.proj);
      gl.uniform4f(U('uT'), (t / 1000) % 3600, plan.wind[0], plan.wind[1], chance); gl.uniform4f(U('uV'), cw, ch, plan.zoom, n); gl.uniform4f(U('uC'), me.position[0] + 0.5, me.position[1] + 0.5, me.position[2], 0.75);
      gl.uniform4f(U('uF'), flow[0], flow[1], plan.gust, LOOK.sand); gl.uniform4i(U('uN'), q[0], q[1], q[2], q[3]); gl.uniform4i(U('uM'), q[4], q[5], q[6], 0); if (n) gl.uniform4fv(U('uAt'), logic.at, 0, n * 4);
      if (logic.dirty && n) gl.uniform4fv(U('uBody'), logic.body, 0, n * 12); send('uStep', logic.steps); send('uHit', logic.hits); send('uWave', logic.waves); logic.sent();
      const say = `${plan.tint}|${plan.sun}|${s.grid}|${share}`; if (fresh || say !== was) { was = say; gl.uniform3f(U('uTint'), ...plan.tint); gl.uniform2f(U('uSun'), ...plan.sun); gl.uniform2i(U('uGrid'), s.grid[0], s.grid[1]); gl.uniform4f(U('uRib'), 8, 1, 0, 0); if (fresh) { gl.uniform1i(U('uSurf'), 10); gl.uniform1i(U('uNoise'), 11); } fresh = false; }
      gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, s.tex); gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, noise); gl.activeTexture(gl.TEXTURE0);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.drawArrays(gl.TRIANGLES, 0, q[6] * 6); drawn = q[6];
      gl.bindVertexArray(null); gl.blendFuncSeparate(...func); gl.useProgram(prev); gl.depthMask(mask); if (!depth) gl.disable(gl.DEPTH_TEST); if (!blend) gl.disable(gl.BLEND);
      return drawn;
    },
    diagnostics: () => ({ people: logic.people.length, steps: logic.steps.n, hits: logic.hits.n, waves: logic.waves.n, quads: drawn, outlines: known.size }),
  };
}
