// G8L-211 雨、沙、雪碰得到人（使用者 12/24：「那個雨目前跟我們的主角沒有互動…沙漠…類似的物理互動…最低的效能消耗，然後最高的品質」）。只有下雨、沙地、雪地；晴天的草地、泥土、石板不做（使用者 12/25 看過樣片：「晴天打怪的地面效果 看起來不如不要」）。
// 每格把「場上最多 24 個人站哪」「頭肩上剛濺起哪幾朵水花」「誰剛踩下一步」「剛才打中誰」幾張小表交給顯示晶片，水花、揚塵自己算往哪邊飛；怪再多都是這些。
//   名單 0.25 秒重挑一次；圖的輪廓每張動作圖只掃一次（之後查表）；腳步、命中、環有新的或過期才重送。沒有東西要畫就一個指令都不送。
//   除了濺在身上的水花，沒有任何東西跟著人走（使用者 12/24：「為什麼有一個沙子的東西跟著怪物跟角色，很奇怪」）：水圈、塵、腳印都留在當初那個地方。
// 原廠對照：雨只落在地面（vendor/rbl/Renderer/Effects/RainWeather.js:718 Altitude.getCellHeight），沙、煙是固定動畫（DB/Effects/EffectTable.js），都不看人；伺服器端 rAthena 不管畫面。
//   業界：頭肩的水花直接在輪廓上放（Lagarde「Water drop 2a」Remember Me）、只做固定長度的短命事件（對馬戰鬼）。來源與授權見 g211-weather-touch/RESEARCH.md；這裡沒有搬別人的程式。
import { CROWN_LIFE, LOOK, MAX, PART, TOUCH_FS, TOUCH_VS } from './odin-gfx-touch-glsl.mjs';
import { KIND, installPrints } from './odin-gfx-prints.mjs';
import { areaOf } from './odin-skill-areas.mjs';
import { noteFault } from './odin-hunt-diary.mjs';

export const TOUCH = Object.freeze({
  // 每一項各自的開關（1 開、0 關）：crown 頭肩水花、step 腳步、hit 命中與倒地、wave 水圈塵浪、wet 衣服變濕沾沙、print 沙地雪地的腳印
  on: Object.freeze({ crown: 1, step: 1, hit: 1, wave: 1, wet: 1, print: 1 }),
  pickMs: 250, fadeMs: 200, keep: 0.8, // 多久重挑一次名單、淡入淡出多久、已在名單裡的距離打幾折（差不多遠的兩隻不會來回換）
  lead: 22, rest: 6, shoulder: 0.45, scans: 3, // 頭肩水花：主角與目標一秒幾朵、其他人一秒幾朵（乘上雨量的機率）；只從身高這個比例以上（頭、肩）彈；一格最多掃幾張新的動作圖
  walkers: 6, stride: 0.8, stepMs: 190, jump: 2.6, side: 0.12, // 踩水花的規則學 Environment+（wet-weather.js：走滿一步而且隔 0.19 秒、一次跳太遠是瞬移不算）
  ringMs: 700, // 雨天的腳步：同一個人隔這麼久才濺一次、放一個水圈（使用者 12/24：疊太多）
  pace: 1.18, // 鞋印隔幾格：原廠走路動畫 8 張走完 4.7 格（EntityRender.js:49 WALK_DIST_TO_MOTION 170.2 ÷ 每張 100），取四分之一輪
  hover: 0.1, // 圖的下緣離地超過幾格＝會飛的，沒有腳印（1,825 種怪量過：走地的最高 0.06、會飛的最低 0.14）
  sameMs: 300, windowMs: 340, burst: 4, togetherMs: 120, together: 3, waveMs: 500, fallMs: 250, queue: 64, // 同一隻 0.3 秒內只濺一次、全場 0.34 秒最多 4 次；0.12 秒內打中 3 隻以上也算大範圍；同一個地方 0.5 秒才再揚一次
  widest: 8, dust: 5.5, last: Object.freeze([0.55, 2.3, 2.3]), // 大範圍：再大（全螢幕技）也只算幾格＝手機畫面看得到的、塵最多撒到幾格（粒子數固定，不隨半徑加）、幾秒結束（照 LOOK：水、沙、雪；大招的白光會蓋住將近一秒，地上的東西要撐得比它久）
  rope: 0.35, joint: 0.35, // 爬行的：尾巴離身體幾格（被拉著走，所以轉彎是圓的）、每幾格接一段拖痕
  wetS: 12, dryS: 45, // 衣服幾秒濕透、幾秒乾（沾沙同一組）
  live: Object.freeze({ step: 1.2, hit: 1.4 }), // 腳步、命中最久幾秒（最長的長相）
});
// 預設開（12/25）。網址 ?touch=old 關、?touch=new 開回來，記在這支裝置上（同 odin-glass.mjs leanChoice）。回 true＝裝
export function touchChoice(search = globalThis.location?.search ?? '', store = null) {
  let q = null; try { q = new URLSearchParams(search).get('touch'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === 'old' || q === 'new') store.setItem('g8l-touch', q); else q = store.getItem('g8l-touch'); } catch { /* 存不了：只照網址 */ }
  return q !== 'old';
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), kicked = (v, k) => (k > 1 ? Math.max(1.6, v * k) : v), /* 1.55 以上著色器改畫一大片很淡的塵 */ PLAYER = new Set([0, 9]), KINDS = new Set([0, 5, 6, 7, 8, 9, 10]), dusty = look => look > LOOK.water; // 玩家、傭兵；玩家、怪、NPC、寵物、生命體、傭兵、精靈（同 odin-gfx.mjs SHADOW_TYPES；坐著的也算）

// ---- 身體的輪廓（水花從上緣彈出來，所以不會浮在半空；下緣離地的是會飛的）
const HALF = 160, tops = new Float32Array(HALF * 2);
// parts：[身體, 頭, 頭飾…]，每個 { spr, act }；action、turn：哪個動作、面向；frames：各自第幾張。回 { lo 左緣, hi 右緣, low 下緣, top 最高, edge: [x, 上緣高, x, 上緣高, …]（圖上每一直行一點，真的在邊上） }（格，離站的位置，畫面上的往右往上）；圖還沒到回 null。
// 每一層放在哪照原廠：身體照自己、頭與頭飾掛在身體的錨點上（EntityRender.js:817）；35 點＝1 格。整張抬高的 0.2 格是世界的往上，著色器 pin 才加。第幾列是上面照 odin-rbl-uploads.mjs stackLayers。
export function outline(parts, action, turn, frames = []) {
  tops.fill(-Infinity); let ax = 0, ay = 0, lo = Infinity, hi = -Infinity, low = Infinity;
  for (const [i, { spr, act }] of parts.entries()) {
    const all = act.actions[(action * 8 + turn) % act.actions.length]?.animations, motion = all?.[(frames[i] ?? 0) % all.length]; if (!motion) continue;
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
  if (hi < lo) return null; const edge = []; let top = -Infinity; for (let k = lo; k <= hi; k++) if (tops[k] > -Infinity) { edge.push((k - HALF + 0.5) / 35, tops[k] / 35); top = Math.max(top, tops[k] / 35); }
  return { lo: (lo - HALF) / 35, hi: (hi + 1 - HALF) / 35, low: low / 35, top, edge: Float32Array.from(edge) };
}
// 現在畫的是第幾張：照原廠 EntityRender.js:922 calcAnimation 同一套（它不外露）。act＝這個動作這個面向的那一組；head：頭與頭飾（站著、坐著時轉頭佔三分之一）；clock＝Date.now()
export function frameOf(e, act, head, clock) {
  const A = e.ACTION, a = e.animation, n = act.animations.length, still = PLAYER.has(e.objecttype) && (e.action === A.IDLE || e.action === A.SIT); if (!n) return 0; if (still && !head) return Math.min(e.headDir || 0, n - 1);
  const count = Math.max(1, still ? Math.floor((a.length || n) / 3) : a.length || n), base = (still ? count * Math.min(e.headDir || 0, n - 1) : 0) + (a.frame || 0); if (a.play === false) return base % n;
  if (e.action === A.WALK && e.walk) return (Math.floor(e.walk._motionPhase || 0) % count + base) % n;
  const k = Math.max(0, Math.floor((clock - a.tick) / (a.speed || act.delay || 150))); return ((a.repeat ? k % count : Math.min(k, count - 1)) + base) % n;
}

// 怪的腳印種類（檔名 → 哪一種）：沒列到的一律小點。飛的由圖的下緣判斷，不用列
const SOLES = [
  [KIND.round, /(?:[rl]ing_?|drops|marin)$/], // 波利那一家：poring、metaling、angeling、jejeling、drops、marin…
  [KIND.crawl, /scorpion|snake|side_winder|boa|anacond|centiped|worm|hode|fabre|larva|caterpillar|vitata|thief_bug(?!_egg)/], // 貼地爬、拖著身體的
  [KIND.claw, /peco(?!.*egg)|pick[yi]|owl_|condor|galapago|gryphon|petit|ferus|acidus|novus|draco$|detale/], // 鳥，和有爪的蜥蜴、龍
  [KIND.paw, /wolf|coyote|garm|leopard|cat$|_cat|nine_tail|lunatic|rabbit|savage|goat|smokie|bigfoot|grizzly|sasquatch|siroma|otter|seal$|poodle|bear|eddga|wild_rose|tarou|cramp|yoyo|choco$|nightmare|gullinbursti|_dog|^mole$/], // 四腳的獸
  [KIND.shoe, /orc_|ork_|goblin|kobol|zombie|ghoul|skel|mummy|munak|bon_gun|raiders|^\d+_[mf]_|^[vl]_/], // 穿鞋、兩隻腳走的
];
// 這個人留什麼腳印：大小照身體；會飛的沒有。shape：outline 回的那一份
export function soleOf(e, shape) {
  if (PLAYER.has(e.objecttype)) return { kind: KIND.shoe, size: (e.xSize ?? 5) / 5, stride: TOUCH.pace, side: TOUCH.side };
  if (shape.low > TOUCH.hover) return null; const half = clamp((shape.hi - shape.lo) / 2, 0.25, 2), name = String(e.files?.body?.act ?? '').toLowerCase().split(/[\\/]/).pop().replace(/\.act\s*$/, ''), kind = SOLES.find(([, re]) => re.test(name))?.[0] ?? KIND.dots, size = clamp(0.6 + half * 0.55, 0.75, 1.7);
  if (kind === KIND.round) return { kind, size: half * 1.3, stride: 1.47, side: 0 }; // 一跳 1.47 格：10 張 × 25 ÷ 170.2
  if (kind === KIND.crawl) return { kind, wide: clamp(half * 0.33, 0.1, 0.42), legs: /scorpion|centiped|thief_bug|caterpillar/.test(name) }; // 拖痕寬約身體的三分之一；有腳的兩側加小腳點（使用者 12/24）
  if (kind === KIND.dots) return { kind, size, stride: 0.45 * size, side: 0 }; // 一片就有左右兩排
  return kind === KIND.shoe ? { kind, size: clamp(half, 0.8, 1.5), stride: TOUCH.pace, side: TOUCH.side } : { kind, size, stride: 0.3 + 0.4 * size, side: clamp(half * 0.36, 0.1, 0.45) };
}

// 名單、水花、腳步、命中（沒有 WebGL，node 直接測）。world：{ each(fn) 場上每一個、hero()、get(編號)、seen(x, 高, z) 在不在畫面裡、body(e) 站著的輪廓（outline 那一份）或 null、
//   edge(e) 現在畫的那一張的輪廓或 null（還沒掃到就等下一格）、light(x, 高, z) 那裡的燈火多亮、look(x, z) 踩到的是什麼（LOOK，-1＝沒有反應：草地、泥土、石板、水裡）、wet() 地面濕不濕、pool(x, z) 水窪 0～1、
//   stamp(種類, x, z, 往前 x, z, 大小, 多深, 左右腳) 蓋一個腳印、strip(接頭, 接頭, 多深, 有沒有腳) 一段拖痕、blast(x, z, 半徑, 打中的怪在哪) 大招的一波、clock() 痕跡的時鐘、area(技能, 出手的人) 大範圍技能 { r 幾格, x, z（地上的落點，可能沒有） } 或 null }；時間一律毫秒（performance.now）
export function createTouch(world, on = { ...TOUCH.on }) {
  const T = TOUCH, people = [], queue = [], later = [], crowns = [], last = new WeakMap(), at = new Float32Array(MAX.people * 4), crown = new Float32Array(MAX.crowns * 4);
  const sheet = (max, width) => ({ a: new Float32Array(max * width * 4), n: 0, max, width: width * 4, dirty: false, ends: [] }), steps = sheet(MAX.steps, 2), hits = sheet(MAX.hits, 3), waves = sheet(MAX.waves, 3); // ends：每一筆什麼時候過期
  let picked = -Infinity, told = [], waved = [], seed = 1, skill = null, dice = 7; const roll = () => { dice = (Math.imul(dice, 1664525) + 1013904223) >>> 0; return dice / 4294967296; };
  function put(s, end, ...v) { // 滿了蓋掉最舊的
    if (s.n === s.max) { s.a.copyWithin(0, s.width); s.n--; s.ends.shift(); }
    s.a.set(v, s.n++ * s.width); s.ends.push(end); s.dirty = true;
  }
  function expire(s, t) { for (let i = s.n - 1; i >= 0; i--) if (t > s.ends[i]) { s.a.copyWithin(i * s.width, (i + 1) * s.width, s.n * s.width); s.n--; s.ends.splice(i, 1); s.dirty = true; } }
  const sec = t => (t / 1000) % 3600, dead = e => e.action === e.ACTION?.DIE;
  const fits = e => e?.position && !e.hideEntity && !e.culled && !e.gr2 && KINDS.has(e.objecttype) && e.job !== 45 && !(e.effectColor && e.effectColor[3] < 0.05) && (!e.remove_tick || dead(e));
  const person = e => people.find(p => p.e === e), soft = (x, z) => dusty(world.look(x, z));
  const join = e => { people.push({ e, w: 0, want: 1, x: e.position[0], z: e.position[1], gone: 0, trod: 0, foot: 1, lead: 1, stepAt: -Infinity, ringAt: -Infinity, slidAt: -Infinity, slid: 0, due: roll(), tail: null, near: false, dead: dead(e), light: 0, known: null, sole: null, half: 0.5, top: 1.5 }); };
  function pick(t) {
    const me = world.hero(), foe = me ? world.get(me.targetGID) : null, list = [], inView = e => world.seen(e.position[0] + 0.5, e.position[2], e.position[1] + 0.5);
    world.each(e => { if (e === me || e === foe || !fits(e) || (dead(e) && !person(e)) || !inView(e)) return; list.push([Math.hypot(e.position[0] - me.position[0], e.position[1] - me.position[1]) * (person(e) ? T.keep : 1), e]); });
    list.sort((a, b) => a[0] - b[0]); const want = new Set(list.slice(0, MAX.people - 2).map(x => x[1])), lead = [me, foe && foe !== me && fits(foe) && inView(foe) ? foe : null];
    for (const p of people) p.want = p.e === lead[1] || want.has(p.e) || (p.e === me && fits(me)) ? 1 : 0;
    for (const e of [...lead, ...want]) if (e && !person(e) && (people.length < MAX.people || drop())) join(e);
    lead.forEach((e, i) => { const k = people.findIndex(p => p.e === e); if (e && k > i) { const [p] = people.splice(k, 1); people.splice(i, 0, p); } }); // 主角固定第 0 個、正在打的第 1 個
    const near = new Set([me, foe, ...list.filter(x => x[1].walk?.total > 0).slice(0, T.walkers - 1).map(x => x[1])]);
    for (const p of people) { p.near = near.has(p.e); p.light = world.light(p.x + 0.5, p.e.position[2] + 1, p.z + 0.5); const b = world.body(p.e); if (b && b !== p.known) { p.known = b; p.sole = soleOf(p.e, b); p.half = Math.max(0.25, (b.hi - b.lo) / 2 * (p.e.xSize ?? 5) / 5); p.top = Math.max(0.5, b.top * (p.e.ySize ?? 5) / 5); } }
    picked = t;
  }
  function drop() { const i = people.findIndex(p => !p.want && p.w <= 0); if (i < 0) return false; people.splice(i, 1); return true; }
  const lookAt = (x, z) => (world.wet() ? LOOK.water : world.look(x, z));
  // 貼地滾的塵：全場加起來最多 PART.billow 片。新的一波拿到完整的份，最舊的那幾圈從這一刻起 0.2 秒內讓掉（記在第 6 格：什麼時候開始讓）
  const billows = (R, at0) => {
    const want = R < 2 ? 4 : Math.min(PART.billow - 2, Math.round(5 + 1.6 * R)), w = waves.width, a = waves.a, live = []; for (let i = 0; i < waves.n; i++) if (dusty(a[i * w + 8]) && a[i * w + 4] > 0 && !a[i * w + 6]) live.push(i * w);
    let sum = want; for (const o of live) sum += a[o + 4]; for (const o of live) { if (sum <= PART.billow) break; a[o + 6] = sec(at0) || 1e-3; sum -= a[o + 4]; } return want;
  };
  const ring = (at0, x, h, z, R, wide, look, ink, light) => { const d = dusty(look), secs = T.last[look]; put(waves, at0 + secs * 1000 + (d ? 250 : 50), x, h, z, sec(at0), d ? billows(R, at0) : 0.3, R, d ? 0 : wide, secs, look, ink, light, seed++ % 997); };
  // 爬行的：身體後面拖著的那一點被拉著走，隔 joint 格接一段；兩段共用接頭，所以是連著的一條、轉彎順
  function crawl(p, s, x, z) {
    const q = p.tail ??= { x, z, a: null, v: 0 }, dx = x - q.x, dz = z - q.z, d = Math.hypot(dx, dz); if (d <= T.rope) return; q.x += dx * (1 - T.rope / d); q.z += dz * (1 - T.rope / d);
    const from = q.a, ex = from ? q.x - from.x : dx, ez = from ? q.z - from.z : dz, e = Math.hypot(ex, ez); if (from && e < T.joint) return; const b = { x: q.x, z: q.z, nx: -ez / e * s.wide, nz: ex / e * s.wide, v: q.v += from ? e : 0, t: world.clock() };
    if (from && soft(from.x, from.z) && soft(b.x, b.z)) world.strip(from, b, 0.9, s.legs); q.a = b;
  }
  function walked(p, t) {
    const [x, z, h] = p.e.position, dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz); if (!d) return; p.x = x; p.z = z; if (d > T.jump) { p.gone = p.trod = 0; p.tail = null; return; }
    const fx = dx / d, fz = dz / d, slid = p.e.isFastMoving === true || d > 0.6, s = p.sole; if (p.w < 0.5 || !(p.near || slid)) return; // slid：一格之內就移了這麼遠＝被擊退（clif_slide 直接換位置，MapEngine/Entity.js:455）
    if (slid) { if (t - p.slidAt > 300) p.slid = 0; p.slidAt = t; const was = p.slid; p.slid += d; if (on.print && s && was < 0.9 && p.slid >= 0.9 && soft(x + 0.5, z + 0.5)) world.stamp(KIND.drag, x + 0.5 - fx * 0.6, z + 0.5 - fz * 0.6, fx, fz, clamp(p.half * 1.6, 0.8, 1.6), 0.5, 1); p.tail = null; } else if (on.print && s?.kind === KIND.crawl) crawl(p, s, x + 0.5, z + 0.5); else if (on.print && s) { // 走滿一步蓋一個，落在剛好走滿的那一點；左右腳輪流、鞋尖微微朝外
      const stride = s.stride * (world.short?.() ?? 1); for (p.trod += d; p.trod >= stride;) {
        p.trod -= stride; p.foot = -p.foot; const cx = x + 0.5 - fx * p.trod - fz * p.foot * s.side, cz = z + 0.5 - fz * p.trod + fx * p.foot * s.side, out = s.side ? 0.1 * p.foot : 0, c = Math.cos(out), n = Math.sin(out);
        if (soft(cx, cz)) world.stamp(s.kind, cx, cz, fx * c - fz * n, fz * c + fx * n, s.size, 1, p.foot);
      }
    }
    p.gone += d; if (!on.step || p.gone < T.stride || t - p.stepAt < T.stepMs) return; // 踩起來的水花、塵
    p.gone = 0; p.stepAt = t; p.lead = -p.lead; const cx = x + 0.5 - fz * p.lead * T.side, cz = z + 0.5 + fx * p.lead * T.side, look = lookAt(cx, cz); if (look < 0) return;
    if (look === LOOK.water) { if (t - p.ringAt < T.ringMs) return; p.ringAt = t; }
    put(steps, t + T.live.step * 1000, cx, h, cz, sec(t), fx, fz, slid ? 1.5 : kicked(clamp(p.half * 1.5, 0.7, 1.5), look === LOOK.water ? 1 : world.kick?.() ?? 1), look + (look === LOOK.water ? Math.min(0.99, world.pool(cx, cz)) : 0));
  }
  // 頭肩水花：從現在畫的這張圖的上緣挑一點（就在邊上），順著那裡的坡往外彈；只挑頭和肩。chance：這個雨量的機率；few：平衡器給幾成（主角與目標不減）
  function splash(t, dt, chance, few) {
    for (const [i, p] of people.entries()) {
      if (p.w < 0.5 || p.dead) continue; p.due = Math.min(2, p.due + (i < 2 ? T.lead : T.rest * few) * chance * dt); if (p.due < 1 || crowns.length >= MAX.crowns) continue; p.due--;
      const E = world.edge(p.e); if (!E) continue; const n = E.edge.length / 2; for (let go = 0; go < 4; go++) {
        const k = Math.floor(roll() * n), x = E.edge[k * 2], y = E.edge[k * 2 + 1]; if (y < E.top * T.shoulder) continue;
        const a = Math.max(0, k - 3), b = Math.min(n - 1, k + 3), slope = (E.edge[b * 2 + 1] - E.edge[a * 2 + 1]) / Math.max(1e-3, E.edge[b * 2] - E.edge[a * 2]), lean = clamp(Math.atan(-slope) * 0.8 + (x - (E.lo + E.hi) / 2) * 0.9, -1.3, 1.3);
        crowns.push({ p, x: x * (p.e.xSize ?? 5) / 5, y: y * (p.e.ySize ?? 5) / 5, t, way: Math.round((lean / 1.3 + 1) * 15.5) }); break;
      }
    }
  }
  // 命中：damage、at（performance.now 毫秒，可以是未來）、crit、from（出手的人，可能不知道）
  function strike(list) { // 同一瞬間的一批
    const targets = [...new Set(list.map(x => x.p))], first = list[0], A = first.skill && soft(first.p.x + 0.5, first.p.z + 0.5) ? world.area(first.skill, first.from) : null, many = A !== null || targets.length >= T.together; // 查技能範圍先只做沙地雪地（中控 12/24：先用簡單的方式做）
    if (many) { // 大範圍技能：以落點為中心（地上的落點；沒有就看出手的人在不在範圍裡，在＝他自己周圍，不在＝被打的那幾隻中間），範圍照技能真正的格數；不在表上而同時打中三隻以上的，照打到多遠
      let cx = 0, cz = 0; for (const p of targets) { cx += p.x / targets.length; cz += p.z / targets.length; } const f = first.from?.position, close = f && Math.hypot(f[0] - cx, f[1] - cz) < (A ? A.r + 0.5 : 3);
      const [px, pz] = A?.x !== undefined ? [A.x, A.z] : close ? f : [cx, cz], R = A ? Math.min(A.r, T.widest) + 0.5 : clamp(0.6 + Math.max(...targets.map(p => Math.hypot(p.x - px, p.z - pz))), 1.5, 3.2), x = px + 0.5, z = pz + 0.5, h = targets[0].e.position[2], look = lookAt(x, z);
      waved = waved.filter(w => first.t - w.t < T.waveMs); if (!waved.some(w => Math.hypot(w.x - x, w.z - z) < R)) {
        waved.push({ t: first.t, x, z }); const spots = targets.map(p => [p.x + 0.5, p.z + 0.5]);
        if (on.wave && look >= 0) ring(first.t, x, h, z, Math.min(R, T.dust), 0.3, look, look ? 0.7 : 0.95, world.light(x, h + 0.5, z));
        if (on.print) later.push([first.t + 60, () => { if (world.look(x, z) === LOOK.sand) world.blast(x, z, R, spots); }]); // 坑只在沙地；塵揚起來的那一刻才挖，看不到地面「啪」一下換掉
      }
    }
    list.sort((a, b) => b.rank - a.rank); let left = many ? 3 : T.burst;
    for (const h of list) {
      const { p } = h; if (!on.hit || left <= 0 || Math.abs(h.t - (last.get(p.e) ?? -Infinity)) < T.sameMs) continue; told = told.filter(x => h.t - x < T.windowMs); if (told.length >= T.burst && h.rank < 3) continue;
      const x = p.x + 0.5, z = p.z + 0.5, up = p.e.position[2], look = lookAt(x, z); if (look < 0) continue; let dx = 0, dz = 0; const f = h.from?.position; if (f) { const a = p.x - f[0], b = p.z - f[1], n = Math.hypot(a, b); if (n > 0.05) { dx = a / n; dz = b / n; } }
      last.set(p.e, h.t); told.push(h.t); left--; put(hits, h.t + T.live.hit * 1000, x, up, z, sec(h.t), dx, dz, h.power, look, p.top * 0.55, p.half, p.light, seed++ % 997);
      if (h.crit && on.wave && look === LOOK.water) put(waves, h.t + 420, x, up, z, sec(h.t), 0.2, 0.9, 0.18, 0.4, look, 0.8, p.light, seed++ % 997);
    }
  }
  function fell(p, t) { // 倒下約 0.25 秒後身體落地
    const s = t + T.fallMs, x = p.x + 0.5, z = p.z + 0.5, up = p.e.position[2], look = lookAt(x, z), w = p.half;
    if (on.print && p.sole && soft(x, z)) later.push([s, () => world.stamp(KIND.pit, x, z, 1, 0, clamp(w * 0.85, 0.45, 1.3), 0.6, 1)]); if (look < 0) return;
    if (on.hit) put(hits, s + T.live.hit * 1000, x, up, z, sec(s), 0, 0, Math.min(1.5, 0.7 + w * 0.6), look + 0.5, 0.1, w, p.light, seed++ % 997);
    let under = false; for (let i = 0; i < waves.n; i++) { const o = i * waves.width, a = waves.a; under ||= a[o + 5] > 2 && Math.hypot(a[o] - x, a[o + 2] - z) < a[o + 5] + 1; } // 大招的塵還在：不另外揚一圈（疊了反而把大的擠掉）
    if (on.wave && !under) ring(s, x, up, z, Math.min(1.7, 0.5 + w), 0.2, look, look ? 0.55 : 0.8, p.light);
  }
  return {
    on, people, at, crown, crowns, steps, hits, waves,
    sent() { steps.dirty = hits.dirty = waves.dirty = false; }, resend() { steps.dirty = hits.dirty = waves.dirty = true; },
    // 這一招是誰放的（EffectManager.spamSkillHit 緊接著就是 Damage.add，MapEngine/Entity.js:1683）
    cast(target, from, id) { skill = { target, from, id }; },
    // Damage.add：沒打中時給的是攻擊的人而且傷害是 0；補血、回魔也走這裡（呼叫端先濾掉）
    hit(damage, e, t, crit = false) {
      if (!(damage > 0) || !e || queue.length >= T.queue) return; const p = person(e); const by = skill?.target === e.GID ? skill : null; let from = by ? world.get(by.from) : null; skill = null; if (!p) return; const me = people[0]?.e;
      if (!from) { if (e !== me && me?.targetGID === e.GID) from = me; else { let best = Infinity; for (const q of people) if (q.e !== e && q.e.targetGID === e.GID) { const d = Math.hypot(q.x - p.x, q.z - p.z); if (d < best) { best = d; from = q.e; } } } }
      const mine = from === me, self = e === me; queue.push({ p, t, crit, from, skill: by?.id, power: (self ? 1.3 : mine ? 1 : 0.8) * (crit ? 1.4 : 1), rank: mine && crit ? 3 : mine ? 2 : self ? 1.5 : 0 });
    },
    step(t, dt, chance = 0, few = 1) {
      const me = world.hero(); if (!me?.position) return; if (t - picked >= T.pickMs || people[0]?.e !== me) pick(t); let gone = false;
      for (let i = 0; i < people.length; i++) {
        const p = people[i], to = p.want && !p.dead && fits(p.e) ? 1 : 0; if (p.w !== to) p.w = to > p.w ? Math.min(1, p.w + dt * 1000 / T.fadeMs) : Math.max(0, p.w - dt * 1000 / T.fadeMs); gone ||= !p.want && p.w <= 0;
        walked(p, t); if (p.dead !== dead(p.e)) { p.dead = !p.dead; if (p.dead) fell(p, t); }
      }
      if (gone) while (drop());
      for (let i = 0; i < people.length; i++) { const p = people[i]; at[i * 4] = p.x + 0.5; at[i * 4 + 1] = p.e.position[2]; at[i * 4 + 2] = p.z + 0.5; at[i * 4 + 3] = p.w; }
      for (let i = crowns.length - 1; i >= 0; i--) if (t - crowns[i].t >= CROWN_LIFE * 1000 || !people.includes(crowns[i].p)) crowns.splice(i, 1);
      if (chance > 0) splash(t, dt, chance, few); for (let i = 0; i < crowns.length; i++) { const c = crowns[i], o = i * 4; crown[o] = c.x; crown[o + 1] = c.y; crown[o + 2] = sec(c.t); crown[o + 3] = people.indexOf(c.p) + 32 * c.way; }
      while (queue.length) { const h = queue.find(x => x.t - t <= 50); if (!h) break; const list = queue.filter(x => Math.abs(x.t - h.t) <= T.togetherMs && x.from === h.from); for (const x of list) queue.splice(queue.indexOf(x), 1); strike(list); }
      for (let i = later.length - 1; i >= 0; i--) if (t >= later[i][0]) later.splice(i, 1)[0][1]();
      if (steps.n) expire(steps, t); if (hits.n) expire(hits, t); if (waves.n) expire(waves, t);
    },
    clear() { people.length = queue.length = later.length = told.length = crowns.length = 0; for (const s of [steps, hits, waves]) { s.n = s.ends.length = 0; s.dirty = true; } picked = -Infinity; waved = []; },
  };
}

// 出水花的機率：雨量 0.35 毛毛雨 0.2、1 中雨 0.6、1.6 暴雨 1（中間直線）
export const crownChance = rain => (rain <= 0.02 ? 0 : Math.min(1, rain < 1 ? 0.2 + (rain - 0.35) * 0.615 : 0.6 + (rain - 1) * 0.667));

// 那一點是不是踩在水裡：格子寫著水，或地面低於這張圖的水位（海邊的淺灘格子多半只寫「可以走」）；高出水位不到 1.5 個浪高的也算：那裡一直被浪蓋過，沙是濕的。water＝Legacy MapRenderer.water，level 往下為正
export const wading = (Altitude, water, x, z) => Boolean(Altitude.getCellType(Math.floor(x), Math.floor(z)) & Altitude.TYPE.WATER) || (water?.vertCount > 0 && -Altitude.getCellHeight(x - 0.5, z - 0.5) > water.level - 1.5 * Math.abs(water.waveHeight || 0));
// gl、glState（odin-gfx trackGlState）、WebGL（Legacy Utils/WebGL.js）；EntityManager、Client、Camera、hero：Legacy 的物件；surface()：頭上最高面 { tex, grid }（odin-gfx-rain.mjs）；noise：雲與起伏雜訊；
// height(x, z)：地面多高（往上為正）；wade(x, z)：那一格是水裡嗎（水裡的地不留腳印、不揚塵）；clock：Legacy 動畫用的時鐘（Date.now）
// 這支很大：Windows（ANGLE D3D11）編 4～5 秒，照原廠寫法一建好就問「編好沒」會把整頁卡住，進場請求跟著逾時（12/25 量到）。
// 有 KHR_parallel_shader_compile 就只送出去、每格問一次編好沒（問這一句不會等）；沒有的瀏覽器一問就會等，所以進場 LATE_MS 之後、真的要畫時才編
const LATE_MS = 20000;
export function buildLater(gl, WebGL, vs, fs) {
  const ext = gl.getExtension?.('KHR_parallel_shader_compile'); if (!ext) { const born = performance.now(); let prog = null; return { get prog() { return prog; }, ready: () => { if (!prog && performance.now() - born >= LATE_MS) prog = WebGL.createShaderProgram.call(WebGL, gl, vs, fs); return Boolean(prog); } }; }
  const prog = gl.createProgram(), parts = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([kind, text]) => { const x = gl.createShader(kind); gl.shaderSource(x, text); gl.compileShader(x); gl.attachShader(prog, x); return x; }); gl.linkProgram(prog); let state = 0; // 0 在編、1 好了、-1 編不過（整組不畫）
  return { prog, ready: () => { if (!state && gl.getProgramParameter(prog, ext.COMPLETION_STATUS_KHR)) { state = gl.getProgramParameter(prog, gl.LINK_STATUS) ? 1 : -1; if (state < 0) { const why = [gl.getProgramInfoLog(prog), ...parts.map(x => gl.getShaderInfoLog(x))]; console.error('touch shader', ...why); noteFault('shader', why.filter(Boolean).join(' ')); } for (const x of parts) gl.deleteShader(x); } return state > 0; } };
}
export function installTouch({ gl, glState, WebGL, EntityManager, EffectManager, Client, Camera, hero, surface, noise, height, wade = () => false, light = () => 0, pool = () => 0, field = { deep: 0, size: 1, step: 1, wind: [0, 0] }, now = () => performance.now(), clock = () => Date.now() }) { // field：雪地多深、腳印放大幾倍（暴風雪，odin-gfx.mjs coat）
  const T = TOUCH, made = buildLater(gl, WebGL, TOUCH_VS, TOUCH_FS), vao = gl.createVertexArray(), loc = {}, clip = new Float32Array(16), ends = new Int32Array(3), was = new Float32Array(7).fill(NaN), worn = [0, 0]; // ends：每一段畫到第幾片；was：上一次送的時段色、光的方向、高度圖；worn：衣服多濕、腳上沾多少沙
  const usable = () => { if (!loc.uMV && made.ready()) for (const name of ['uMV', 'uP', 'uT', 'uV', 'uGlow', 'uN', 'uAt', 'uCrown', 'uStep', 'uHit', 'uWave', 'uTint', 'uSun', 'uGrid', 'uSurf', 'uNoise']) loc[name] = gl.getUniformLocation(made.prog, name); return Boolean(loc.uMV); }; // 還在編：這一格先不畫
  const prints = installPrints({ gl, glState, WebGL, height, sandy: (x, z) => soilAt(x, z) === LOOK.sand }), books = new Map(), looks = new WeakMap(); let isWet = false, tick = null, tickAt = 0, last = null, drawn = 0, soil = null, scans = 0, given = 1;
  const soilAt = (x, z) => { const k = soil ? soil.kinds[Math.min(soil.height - 1, Math.max(0, z >> 1)) * soil.width + Math.min(soil.width - 1, Math.max(0, x >> 1))] : 0; return !k || wade(x, z) ? -1 : k; }, look = (x, z) => { const k = soilAt(x, z); return k < 0 && field.dusted && soil && !wade(x, z) ? LOOK.sand : k; }; // dusted：沙塵暴在石板上鋪了一層薄沙，也踩得出腳印（但挖不出坑）
  // // 那裡是什麼地（LOOK；-1＝沒有反應）：地圖檔一塊地＝2×2 走路格
  // 輪廓：同一組檔（身體、頭、頭飾）共用一本，一張動作圖只掃一次（COMMON「算一次大家用」：同一種怪共用），一格最多掃 TOUCH.scans 張新的，沒輪到回 null。posed＝false 站著第一張（判斷大小、會不會飛）；true＝現在畫的那一張
  function shapeOf(e, posed) {
    const f = e.files, pc = PLAYER.has(e.objecttype); if (!f?.body?.act || !f.body.spr) return null; let s = looks.get(e); if (!s) looks.set(e, s = { names: ['', '', '', '', ''], book: null, parts: null });
    const want = [f.body, pc ? f.head : null, pc && e.accessory > 0 ? f.accessory : null, pc && e.accessory2 > 0 ? f.accessory2 : null, pc && e.accessory3 > 0 ? f.accessory3 : null]; let same = s.parts !== null; want.forEach((p, i) => { const n = p?.act && p.spr ? p.act : ''; if (s.names[i] !== n) { s.names[i] = n; same = false; } });
    if (!same) { s.parts = null; const files = []; for (const p of want) { if (!p?.act || !p.spr) continue; const act = Client.loadFile(p.act), spr = act && Client.loadFile(p.spr); if (!spr) return null; files.push({ spr, act }); } const key = s.names.join('|'); s.book = books.get(key); if (!s.book) books.set(key, s.book = new Map()); s.parts = files; }
    const a = posed ? Math.max(0, e.action) : 0, turn = ((Camera?.direction ?? 0) + e.direction + 8) % 8, frames = posed ? s.parts.map(({ act }, i) => { const x = act.actions[(a * 8 + turn) % act.actions.length]; return x ? frameOf(e, x, i > 0, clock()) : 0; }) : []; let code = a * 8 + turn; for (let i = 0; i < 5; i++) code = code * 64 + (frames[i] ?? 0);
    let shape = s.book.get(code); if (shape === undefined) { if (scans >= T.scans) return null; scans++; shape = outline(s.parts, a, turn, frames); if (shape) s.book.set(code, shape); } return shape;
  }
  const seen = (x, up, z) => { const m = clip, w = m[3] * x - m[7] * up + m[11] * z + m[15]; if (w < 0.5) return false; const cx = (m[0] * x - m[4] * up + m[8] * z + m[12]) / w, cy = (m[1] * x - m[5] * up + m[9] * z + m[13]) / w; return Math.abs(cx) < 1.15 && cy > -1.4 && cy < 1.15; }; // 腳在畫面下緣外、身體在畫面裡的也算
  const logic = createTouch({ each: fn => EntityManager.forEach(fn), hero, get: id => (id ? EntityManager.get(id) : null), seen, body: e => shapeOf(e, false), edge: e => shapeOf(e, true), light, look, pool, wet: () => isWet, short: () => (field.deep > 0 ? field.step : 1), kick: () => (field.deep > 0 ? field.kick : field.dusted ? 1.7 : 1), stamp: (kind, x, z, fx, fz, size, ...a) => prints.prints.stamp(kind, x, z, fx, fz, size * (field.deep > 0 ? field.size : 1), ...a), strip: (...a) => prints.prints.strip(...a), blast: (...a) => prints.prints.blast(...a), clock: () => prints.prints.clock, area }), on = logic.on;
  // 誰放了哪一招、幾級、落在哪：Legacy 收到封包時叫的三支（MapEngine/Entity.js:1683、1729，MapEngine/Skill.js:142），包一層記下來、原函式照呼叫
  const casts = new Map(), note = (from, id) => { const key = from + '|' + id; let c = casts.get(key); if (!c) { if (casts.size > 200) casts.clear(); casts.set(key, c = { level: 0, at: -Infinity, x: 0, z: 0 }); } return c; };
  function area(id, from) { const c = note(from?.GID, id), r = areaOf(id, c.level); return !r ? null : now() - c.at < 15000 ? { r, x: c.x, z: c.z } : { r }; } // 地面技能：十五秒內那一次的落點
  const over = (name, fn) => { const was = EffectManager?.[name]; if (typeof was === 'function') EffectManager[name] = function (...a) { fn(...a); return was.apply(this, a); }; };
  over('spamSkillHit', (id, target, at, from) => { logic.cast(target, from, id); }); over('spamSkillMotion', (id, from, target, at, type, level) => { note(from, id).level = level; });
  over('spamSkill', (id, target, spot, at, from, level) => { if (spot) { const c = note(from, id); c.level = level; c.at = now(); c.x = spot[0]; c.z = spot[1]; } });
  const send = (l, s) => { if (s.dirty && s.n) gl.uniform4fv(l, s.a, 0, s.n * s.width); };
  return {
    on, logic, wear: () => worn,
    hit(damage, e, at, type, TYPE) { if (type && type & (TYPE.HEAL | TYPE.SP | TYPE.MISS)) return; logic.hit(damage, e, now() + (Math.min(3000, Math.max(0, at - tickAt)) || 0), Boolean(type & TYPE.CRIT)); },
    onMap(ground) { logic.clear(); worn[0] = worn[1] = 0; prints.free(); last = null; tick = null; soil = ground?.kinds ? { kinds: ground.kinds, width: ground.width, height: ground.height } : null; if (on.print && soil?.kinds.includes(LOOK.sand)) prints.load(); }, // ground：Legacy 的地面資料（kinds 由背景執行緒查好，odin-ground-kinds.mjs）
    contextRestored() { was.fill(NaN); logic.resend(); prints.lost(); },
    bake: () => prints.bake(given > 0), // 清畫面之前：這一格新打出來的坑
    // 地面畫完之後：沙地、雪地的腳印（人物之前，人才會踩在上面）
    ground(view, proj, sun, fog) {
      if (!(given > 0)) return; if (on.print) { const n = Math.hypot(sun[0], sun[2]) || 1; prints.draw(view, proj, [sun[0] / n, sun[2] / n, clamp(n / Math.max(0.05, -sun[1]), 0.85, 1.15)], fog?.exist && fog.use ? [fog.near, fog.far] : [1e6, 2e6], snowy(), Math.min(1, given * 2), field.deep, field.wind); }
      rolling(view, proj);
    },
    // plan：{ tick, view, proj, rain, wet（地面多濕）, sand（沙塵天多濃：小腿沾沙）, wind: [x, z] 格/秒, gust 0～1, tint, sun: [x, y] 畫面上, share 平衡器給幾成, zoom }
    frame(plan) {
      drawn = 0; const t = now(), me = hero(), s = surface(); if (!me?.position || !s || !plan.view || !plan.proj) return 0; const { view: V, proj: P } = plan, few = given = plan.share ?? 1;
      if (plan.tick !== tick) { // 同一格畫好幾次（子畫面、漫畫小格、連畫）只換鏡頭
        tick = tickAt = plan.tick; scans = 0; const dt = last === null ? 0 : Math.min(0.25, (t - last) / 1000); last = t; isWet = plan.rain > 0.02 || plan.wet > 0.3;
        const soak = on.wet ? Math.min(1, plan.rain) : 0, dust = on.wet ? 0.45 * Math.min(1, plan.sand) : 0; worn[0] = soak > worn[0] ? Math.min(soak, worn[0] + dt / T.wetS) : Math.max(soak, worn[0] - dt / T.dryS); worn[1] = dust > worn[1] ? Math.min(dust, worn[1] + dt * 0.45 / T.wetS) : Math.max(dust, worn[1] - dt * 0.45 / T.dryS);
        for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) clip[c * 4 + r] = P[r] * V[c * 4] + P[4 + r] * V[c * 4 + 1] + P[8 + r] * V[c * 4 + 2] + P[12 + r] * V[c * 4 + 3];
        prints.prints.step(dt, plan.gust, field.deep > 0 ? field.fill : null); if (few > 0) logic.step(t, dt, on.crown ? crownChance(plan.rain) : 0, few);
      }
      if (!(few > 0)) { if (logic.people.length) logic.clear(); return 0; } // 平衡器第 2 級起整組關：一個指令都不送，關著時打中的也不補
      let q = 0; ends[0] = q += logic.crowns.length * PART.crown; ends[1] = q += logic.steps.n * PART.step; ends[2] = q += logic.hits.n * PART.hit; q += logic.waves.n * PART.wave; if (!q || !usable()) return 0;
      const blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST), func = [...glState.blend], prev = glState.program, mask = glState.depthMask;
      gl.useProgram(made.prog); gl.bindVertexArray(vao); gl.uniformMatrix4fv(loc.uMV, false, V); gl.uniformMatrix4fv(loc.uP, false, P);
      gl.uniform4f(loc.uT, (t / 1000) % 3600, plan.wind[0], plan.wind[1], few); gl.uniform4f(loc.uV, gl.canvas.width, gl.canvas.height, plan.zoom, 0); gl.uniform1f(loc.uGlow, logic.people[0]?.light ?? 0); gl.uniform3i(loc.uN, ends[0], ends[1], ends[2]);
      if (ends[0]) { gl.uniform4fv(loc.uAt, logic.at, 0, logic.people.length * 4); gl.uniform4fv(loc.uCrown, logic.crown, 0, logic.crowns.length * 4); }
      send(loc.uStep, logic.steps); send(loc.uHit, logic.hits); send(loc.uWave, logic.waves); logic.sent();
      const { tint, sun } = plan; if (was[0] !== Math.fround(tint[0]) || was[1] !== Math.fround(tint[1]) || was[2] !== Math.fround(tint[2])) { was[0] = tint[0]; was[1] = tint[1]; was[2] = tint[2]; gl.uniform3f(loc.uTint, tint[0], tint[1], tint[2]); }
      if (was[3] !== Math.fround(sun[0]) || was[4] !== Math.fround(sun[1])) { was[3] = sun[0]; was[4] = sun[1]; gl.uniform2f(loc.uSun, sun[0], sun[1]); }
      if (was[5] !== s.grid[0] || was[6] !== s.grid[1]) { was[5] = s.grid[0]; was[6] = s.grid[1]; gl.uniform2i(loc.uGrid, s.grid[0], s.grid[1]); gl.uniform1i(loc.uSurf, 10); gl.uniform1i(loc.uNoise, 11); }
      gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, s.tex); gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, noise); gl.activeTexture(gl.TEXTURE0);
      gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.drawArrays(gl.TRIANGLES, 0, q * 6); drawn = q;
      gl.bindVertexArray(null); gl.blendFuncSeparate(...func); gl.useProgram(prev); gl.depthMask(mask); if (!depth) gl.disable(gl.DEPTH_TEST); if (!blend) gl.disable(gl.BLEND);
      return drawn;
    },
    diagnostics: () => ({ people: logic.people.length, crowns: logic.crowns.length, steps: logic.steps.n, hits: logic.hits.n, waves: logic.waves.n, quads: drawn, prints: prints.drawn, outlines: [...books.values()].reduce((n, b) => n + b.size, 0) }),
  };
  // 貼地往外滾的塵：地面畫完、人物之前，所以蓋不到人和怪。參數（時段色、落點那幾圈）上一格的 frame 已經送過；平衡器一減量就先淡掉它（給到一半時已經沒了），坑留著
  function rolling(V, P) {
    const { waves: w } = logic; let any = false; for (let i = 0; i < w.n; i++) any ||= dusty(w.a[i * w.width + 8]) && w.a[i * w.width + 4] > 0; if (!any || given <= 0.5 || w.dirty || !usable()) return;
    const blend = gl.isEnabled(gl.BLEND), depth = gl.isEnabled(gl.DEPTH_TEST), func = [...glState.blend], prev = glState.program, mask = glState.depthMask;
    gl.useProgram(made.prog); gl.bindVertexArray(vao); gl.uniformMatrix4fv(loc.uMV, false, V); gl.uniformMatrix4fv(loc.uP, false, P); gl.uniform4f(loc.uV, gl.canvas.width, gl.canvas.height, Camera?.zoom ?? 125, -1); gl.uniform3i(loc.uN, 0, 0, 0);
    gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, surface().tex); gl.activeTexture(gl.TEXTURE11); gl.bindTexture(gl.TEXTURE_2D, noise); gl.activeTexture(gl.TEXTURE0);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
    for (let i = 0; i < w.n; i++) if (dusty(w.a[i * w.width + 8]) && w.a[i * w.width + 4] > 0) gl.drawArrays(gl.TRIANGLES, i * PART.wave * 6, w.a[i * w.width + 4] * 6);
    gl.bindVertexArray(null); gl.blendFuncSeparate(...func); gl.useProgram(prev); gl.depthMask(mask); if (!depth) gl.disable(gl.DEPTH_TEST); if (!blend) gl.disable(gl.BLEND);
  }
  function snowy() { const e = hero(); return Boolean(e?.position) && look(e.position[0] + 0.5, e.position[1] + 0.5) === LOOK.snow; }
}
