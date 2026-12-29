// G8L-211 四個天象的互動接進氣象主幹（odin-weather-stage.mjs 用）：日蝕、流星雨、血月、彩虹各自的互動模組由這裡裝、餵資料、照順序畫、結束全部還回去。
// 事件在這張圖進行中才會裝；其他時候 step 回 null、什麼都不算不畫。只有看的人自己的畫面：不推人、不請求、沒有計時器。
import { bloodClock, installBloodmoon } from './odin-bloodmoon-touch.mjs';
import { eclipseClock, installEclipse, shadowOf } from './odin-eclipse-touch.mjs';
import { installMeteor } from './odin-meteor-touch.mjs';
import { bowClock, installRainbow } from './odin-rainbow-touch.mjs';
import { lampAt } from './odin-sky-touch.mjs';
import { PLACES, placesOf } from './odin-weather-spots.mjs';

const INSTALL = Object.freeze({ eclipse: installEclipse, meteors: installMeteor, bloodmoon: installBloodmoon, rainbow: installRainbow });
const CLOCK = Object.freeze({ eclipse: eclipseClock, bloodmoon: bloodClock, rainbow: bowClock });
export const SKY_TOUCH = Object.freeze({
  scanMs: 200, poolMs: 2000, // 身邊的人與燈、水窪幾毫秒重看一次
  pool: Object.freeze({ reach: 9, least: 0.55, apart: 3, r: 2, most: 8 }), // 主角幾格內找水窪、多深才算、彼此隔幾格、一塊多大、最多幾個
  tree: Object.freeze({ cell: 5, high: 3, least: 12, r: 3 }), // 會擺的葉子離地幾格以上算樹冠；五格一堆、一堆至少幾個三角形；樹蔭多大
  lamp: Object.freeze({ far: 40, reach: 80, gain: 0.55, lead: 3 }), // 火流星當成天上一盞很遠的燈：離主角幾格、照多遠、多亮（真實影片沒拍到它照亮地面，亮度是推測，所以調低）
  post: Object.freeze({ reach: 0.55, least: 12, bands: 8, over: 0.5, wide: 0.5 }), // 燈柱的輪廓：離燈心幾格內的頂點算它的、至少幾個、切幾段高、燈心上面再算幾格、最寬幾格
  watchMs: 4500, // 停下來看多久
  emote: Object.freeze({ look: 0, cheer: 21 }), // 原廠表情（DB/Emotions.js）：抬頭＝驚嘆號、歡呼＝讚
});
// 這一刻遮了多少／虹多亮、是不是在退場：天空、光照、互動、播報同一條。流星雨沒有＝null（照原本的階段）
export const skyClock = (e, ms) => CLOCK[e.kind]?.(e, ms) ?? null;
// 直射光（影子）還剩幾成：全食、血月時地上沒有影子
export const bodyLit = (e, ms) => (e.kind === 'eclipse' ? shadowOf(eclipseClock(e, ms), ms) : e.kind === 'bloodmoon' ? 1 - bloodClock(e, ms).deep : 1);

// 樹在哪：模型頂點還在手上的那一刻，把會擺的葉子按五格一堆算中心。回 [[x, z, 樹蔭半徑, 樹冠離地]]。models：{ vertices（每點 9 個數、前 3 個是世界座標）, infos }；ground(x, z)：地面的世界 y（往上是負）
export function treesFrom({ vertices, infos }, sway, ground) {
  const T = SKY_TOUCH.tree, leaves = new Set(sway), heaps = new Map();
  for (const info of infos) {
    if (!leaves.has(String(info.filename ?? '').replace(/^data[\\/]texture[\\/]/i, ''))) continue;
    for (let v = info.keptFrom; v < info.keptFrom + info.kept; v += 3) {
      const x = vertices[v * 9], z = vertices[v * 9 + 2], up = ground(x, z) - vertices[v * 9 + 1]; if (!(up >= T.high)) continue;
      const key = Math.floor(x / T.cell) * 4096 + Math.floor(z / T.cell), h = heaps.get(key) ?? [0, 0, 0, 0]; h[0] += x; h[1] += z; h[2] += up; h[3]++; heaps.set(key, h);
    }
  }
  return [...heaps.values()].filter(h => h[3] >= T.least).map(([x, z, up, n]) => [x / n, z / n, T.r, up / n]);
}
// 燈柱長什麼樣：模型頂點還在手上的那一刻，把燈心附近的頂點按高度分段、每段記最寬。回 [{ x, z, high, wide: [每段半寬] }]；掛在牆上、沒有落地的不算（不然地上會有一塊沒有主體的影子）
export function postsFrom({ vertices, infos }, lights, ground) {
  const P = SKY_TOUCH.post, cells = new Map(), all = lights.map(l => ({ x: l[0], z: l[2], base: ground(l[0], l[2]), high: 0, n: 0, low: Infinity, wide: new Float32Array(P.bands) })), key = (x, z) => Math.floor(x) * 4096 + Math.floor(z);
  for (const [i, p] of all.entries()) { p.high = p.base - lights[i][1] + P.over; if (p.high > 1 + P.over) for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const k = key(p.x + a, p.z + b); if (cells.has(k)) cells.get(k).push(p); else cells.set(k, [p]); } }
  for (const info of infos) for (let v = info.keptFrom; v < info.keptFrom + info.kept; v++) {
    const x = vertices[v * 9], z = vertices[v * 9 + 2]; for (const p of cells.get(key(x, z)) ?? []) {
      const d = Math.hypot(x - p.x, z - p.z), up = p.base - vertices[v * 9 + 1]; if (d > P.reach || up > p.high || up < -0.5) continue;
      const k = Math.min(P.bands - 1, Math.floor(Math.max(0, up) / p.high * P.bands)); p.wide[k] = Math.max(p.wide[k], Math.min(P.wide, d)); p.low = Math.min(p.low, up); p.n++; }
  }
  return all.filter(p => p.n >= P.least && p.low < 0.5).map(({ x, z, high, wide }) => { // 柱子中間沒有頂點的那幾段：照上下兩段補
    for (let k = 1; k < P.bands; k++) if (!wide[k]) { let j = k; while (j < P.bands && !wide[j]) j++; wide[k] = j < P.bands ? Math.min(wide[k - 1], wide[j]) : 0; } return { x, z, high, wide };
  });
}
// 主角附近水夠深的點：深的先挑，彼此隔開
export function poolsNear(depth, [x0, z0]) {
  const P = SKY_TOUCH.pool, found = [], out = [];
  for (let x = Math.floor(x0) - P.reach; x <= x0 + P.reach; x++) for (let z = Math.floor(z0) - P.reach; z <= z0 + P.reach; z++) { const d = depth(x + 0.5, z + 0.5); if (d >= P.least) found.push([x + 0.5, z + 0.5, d]); }
  found.sort((a, b) => b[2] - a[2]);
  for (const [x, z] of found) if (out.length < P.most && out.every(o => Math.hypot(o[0] - x, o[1] - z) >= P.apart)) out.push([x, z, P.r]);
  return out;
}
// 火流星 → 一盞燈 [x, y, z, 照多遠, r, g, b]（同 odin-gfx.mjs pickLights 那一份；燈會再乘時段色，先除掉）
export function fireLamp(light, [x, z], ground, tint) {
  const L = SKY_TOUCH.lamp, near = (1 - (L.far / L.reach) ** 2) ** 2;
  return Object.assign([x + light.dir[0] * L.far, -ground + light.dir[1] * L.far, z + light.dir[2] * L.far, L.reach, ...light.color.map((c, i) => c * light.k * L.gain / near / Math.max(0.05, tint[i]))], { lead: L.lead }); // lead：人影挑光的時候多看重它幾倍，不然只有最亮的 0.4 秒贏過月亮，影子來不及轉
}

// kit：{ gl, glState, WebGL }；height(x, z) 往上為正；near(at)＝身邊的人（weather-stage 那一份）；emote(id, 表情)；calm()：玩家要不要減少動態
export function createSkyTouches({ gfx, kit, height, near, emote, watch = () => {}, calm }) {
  const mapsOf = k => new Set(placesOf(k).flatMap(p => PLACES[p].map(s => s.map))), ECLIPSE_MAPS = mapsOf('eclipse'), METEOR_MAPS = mapsOf('meteors'); let trees = { map: null, list: [] }, posts = { map: null, list: [] };
  let touch = null, kind = null, o = null, scanAt = -Infinity, poolAt = -Infinity, people = [], npcs = new Set(), lamps = [], pools = [], wet = 0;
  const leaves = gfx.coat.leaves = (map, models, scene, ground) => { // 載圖時一次，只在日蝕、流星雨會來的圖；出錯就沒有光斑、沒有燈柱影子，不影響載圖
    trees = { map, list: [] }; if (ECLIPSE_MAPS.has(map)) try { trees.list = treesFrom(models, scene.sway ?? [], ground); } catch { /* 沒有光斑 */ }
    posts = { map, list: [] }; if (METEOR_MAPS.has(map)) try { posts.list = postsFrom(models, scene.lights ?? [], ground); } catch { /* 燈柱沒有影子 */ }
  };
  if (gfx.coat.held) { leaves(...gfx.coat.held); gfx.coat.held = null; } // 第一張圖在這支之前就載好了
  const pool = Object.assign((x, z) => gfx.poolAt(x, z), { toString: () => `pool${wet}` }); // 名字裡有水位：雨水退了，那幾塊的形狀才會重算
  function scan(ms, me) {
    if (ms - scanAt < SKY_TOUCH.scanMs && ms >= scanAt) return; scanAt = ms; const list = near(me);
    people = list.map(p => ({ id: p.id, x: p.x + 0.5, z: p.z + 0.5 })); npcs = new Set(list.filter(p => p.npc).map(p => p.id)); lamps = gfx.lamps().map(l => [l[0], l[2], l[3]]);
    if (kind === 'rainbow' && (ms - poolAt >= SKY_TOUCH.poolMs || ms < poolAt)) { poolAt = ms; wet = Math.round((gfx.shadowLight.env?.weather.puddle ?? 0) * 20); pools = poolsNear(gfx.poolAt, me); }
  }
  const off = () => { o = null; if (gfx.coat.lamp) gfx.coat.lamp = null; };
  return {
    // 每格一次（角色之前）。w：天上那一份（wonderOf）；me：主角 [x, z]
    step(e, ms, me, { view, proj, level, w, tint }) {
      if (!INSTALL[e?.kind] || !me || !w) { off(); return null; }
      if (!touch) { touch = INSTALL[e.kind]({ ...kit(), height, pool }); kind = e.kind; scanAt = poolAt = -Infinity; }
      scan(ms, me);
      o = touch.step({ ms, event: { ...e, toward: w.toward }, hero: { x: me[0], z: me[1] }, people, view, proj, level, reduced: calm(), sun: w.sun, moon: w.moon, trees: trees.map === e.map ? trees.list : [], lamps, lamp: lampAt(lamps, ...me), pools, posts: posts.map === e.map ? posts.list : [] });
      gfx.coat.lamp = o?.light ? fireLamp(o.light, me, height(...me), tint) : null;
      for (const r of o?.reacts ?? []) if (npcs.has(r.id)) { emote(r.id, SKY_TOUCH.emote[r.kind]); if (o.look) watch(r.id, o.look, SKY_TOUCH.watchMs); } // 只有居民；玩家的角色不替他表情
      return o;
    },
    ground: (view, proj) => (o ? touch.ground?.(o, view, proj) ?? 0 : 0), // 地面之後、角色之前：光斑、條紋、水窪裡的虹
    above: (view, proj, aspect) => (o ? (touch.sky?.(o, view, proj) ?? 0) + (touch.screen?.(o, aspect) ?? 0) : 0), // 角色之後、介面之前：星星、火流星、刺白
    dim: () => o?.dim ?? 1, // 暗的流星看得到幾成
    free() { off(); touch?.free(); touch = kind = null; people = []; lamps = []; pools = []; npcs.clear(); },
    lost() { touch?.lost(); },
    diagnostics: () => (touch ? { kind, trees: trees.list.length, posts: posts.list.length, pools: pools.length, lamp: Boolean(gfx.coat.lamp), ...touch.diagnostics() } : null),
  };
}
