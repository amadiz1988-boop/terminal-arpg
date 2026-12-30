// G8L-211 四個天象的互動接進氣象主幹（odin-weather-stage.mjs 用）：日蝕、流星雨、血月、彩虹各自的互動模組由這裡裝、餵資料、照順序畫、結束全部還回去。
// 事件在這張圖進行中才會裝；其他時候 step 回 null、什麼都不算不畫。只有看的人自己的畫面：不推人、不請求、沒有計時器。
import { bloodClock, installBloodmoon } from './odin-bloodmoon-touch.mjs';
import { eclipseClock, installEclipse, shadowOf } from './odin-eclipse-touch.mjs';
import { installMeteor } from './odin-meteor-touch.mjs';
import { bowClock, installRainbow } from './odin-rainbow-touch.mjs';
import { skyModels } from './odin-sky-models.mjs';
import { lampAt } from './odin-sky-touch.mjs';
import { PLACES, placesOf } from './odin-weather-spots.mjs';

const INSTALL = Object.freeze({ eclipse: installEclipse, meteors: installMeteor, bloodmoon: installBloodmoon, rainbow: installRainbow });
const CLOCK = Object.freeze({ eclipse: eclipseClock, bloodmoon: bloodClock, rainbow: bowClock });
export const SKY_TOUCH = Object.freeze({
  scanMs: 200, poolMs: 2000, // 身邊的人與燈、水窪幾毫秒重看一次
  pool: Object.freeze({ reach: 9, least: 0.55, apart: 3, r: 2, most: 8 }), // 主角幾格內找水窪、多深才算、彼此隔幾格、一塊多大、最多幾個
  lamp: Object.freeze({ far: 40, reach: 80, gain: 0.55, lead: 3 }), // 火流星當成天上一盞很遠的燈：離主角幾格、照多遠、多亮（真實影片沒拍到它照亮地面，亮度是推測，所以調低）
  watchMs: 4500, // 停下來看多久
  emote: Object.freeze({ look: 0, cheer: 21 }), // 原廠表情（DB/Emotions.js）：抬頭＝驚嘆號、歡呼＝讚
});
// 這一刻遮了多少／虹多亮、是不是在退場：天空、光照、互動、播報同一條。流星雨沒有＝null（照原本的階段）
export const skyClock = (e, ms) => CLOCK[e.kind]?.(e, ms) ?? null;
// 直射光（影子）還剩幾成：全食、血月時地上沒有影子
export const bodyLit = (e, ms) => (e.kind === 'eclipse' ? shadowOf(eclipseClock(e, ms), ms) : e.kind === 'bloodmoon' ? 1 - bloodClock(e, ms).deep : 1);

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

// kit：{ gl, glState, WebGL }；height(x, z) 往上為正；near(at)＝身邊的人（weather-stage 那一份）；emote(id, 表情)
export function createSkyTouches({ gfx, kit, height, near, emote, watch = () => {} }) {
  const mapsOf = k => new Set(placesOf(k).flatMap(p => PLACES[p].map(s => s.map))), ECLIPSE_MAPS = mapsOf('eclipse'), METEOR_MAPS = mapsOf('meteors'); let found = gfx.coat.held; gfx.coat.held = null; // found：這張圖的樹與燈柱；第一張圖在這支之前就載好了，odin-gfx.mjs 先替它算好放在 held
  let touch = null, kind = null, o = null, scanAt = -Infinity, poolAt = -Infinity, people = [], npcs = new Set(), lamps = [], pools = [], wet = 0;
  gfx.coat.leaves = (map, models, scene, ground) => { found = skyModels(map, models, scene, ground, ECLIPSE_MAPS.has(map), METEOR_MAPS.has(map)); }; // 載圖時一次，只在日蝕、流星雨會來的圖
  const pool = Object.assign((x, z) => gfx.poolAt(x, z), { toString: () => `pool${wet}` }); // 名字裡有水位：雨水退了，那幾塊的形狀才會重算
  function scan(ms, me) {
    if (ms - scanAt < SKY_TOUCH.scanMs && ms >= scanAt) return; scanAt = ms; const list = near(me);
    people = list.map(p => ({ id: p.id, x: p.x + 0.5, z: p.z + 0.5 })); npcs = new Set(list.filter(p => p.npc).map(p => p.id)); lamps = gfx.lamps().map(l => [l[0], l[2], l[3]]);
    if (kind === 'rainbow' && (ms - poolAt >= SKY_TOUCH.poolMs || ms < poolAt)) { poolAt = ms; wet = Math.round((gfx.shadowLight.env?.weather.puddle ?? 0) * 20); pools = poolsNear(gfx.poolAt, me); }
  }
  const off = () => { o = null; if (gfx.coat.lamp) gfx.coat.lamp = null; };
  return {
    // 每格一次（角色之前）。w：天上那一份（wonderOf）；me：主角 [x, z]
    step(e, ms, me, { view, proj, level, w, tint, far, open }) { // far：鏡頭離主角多遠；open：這張圖有沒有天空
      if (!INSTALL[e?.kind] || !me || !w) { off(); return null; }
      if (!touch) { touch = INSTALL[e.kind]({ ...kit(), height, pool }); kind = e.kind; scanAt = poolAt = -Infinity; }
      scan(ms, me);
      o = touch.step({ ms, event: { ...e, toward: w.toward }, hero: { x: me[0], z: me[1] }, people, view, proj, far, open, level, sun: w.sun, moon: w.moon, trees: found?.map === e.map ? found.trees : [], lamps, lamp: lampAt(lamps, ...me), pools, posts: found?.map === e.map ? found.posts : [] });
      gfx.coat.lamp = o?.light ? fireLamp(o.light, me, height(...me), tint) : null;
      for (const r of o?.reacts ?? []) if (npcs.has(r.id)) { emote(r.id, SKY_TOUCH.emote[r.kind]); if (o.look) watch(r.id, o.look, SKY_TOUCH.watchMs); } // 只有居民；玩家的角色不替他表情
      return o;
    },
    ground: (view, proj) => (o ? touch.ground?.(o, view, proj) ?? 0 : 0), // 地面之後、角色之前：光斑、條紋、水窪裡的虹
    above: (view, proj, aspect) => (o ? (touch.sky?.(o, view, proj) ?? 0) + (touch.screen?.(o, aspect) ?? 0) : 0), // 角色之後、介面之前：星星、火流星、刺白
    dim: () => o?.dim ?? 1, // 暗的流星看得到幾成
    free() { off(); touch?.free(); touch = kind = null; people = []; lamps = []; pools = []; npcs.clear(); },
    lost() { touch?.lost(); },
    diagnostics: () => (touch ? { kind, trees: found?.trees.length ?? 0, posts: found?.posts.length ?? 0, pools: pools.length, lamp: Boolean(gfx.coat.lamp), ...touch.diagnostics() } : null),
  };
}
