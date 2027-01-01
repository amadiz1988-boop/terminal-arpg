// G8L-211 船現在怎麼了：給居民（g211-npc-sightseeing）、廣播、畫面共用的唯讀接口。全部由班次時刻直接算，不存狀態、不連線、不輪詢；大家同一刻算出同一個答案。
import { BERTH, NEAR, TRAVEL, flight, flightAt, flightLeg, shipPose } from './odin-ship-motion.mjs';
import { LAST, shutAt } from './odin-ship-lines.mjs';
import { bump } from './odin-ship-sway.mjs';
import { deckContains, SEA_CORE, SEA_EXTENSIONS, SEA_HOLES } from './odin-sea-deck-profile.mjs';

const ARRIVED = 20, CALM = 10, CLIMB = Object.freeze({ air: 90, ship: 60 }); // 秒：停妥後這段算「剛到站」；亂流結束後這段算「亂流過後」；起飛後多久離開這座城（飛空艇上到雲上、海船出港）
// 船上的階段（人在甲板）：arrive 剛到站 → board 停靠中 → last 最後登船 → closed 截止、收板 → depart 起飛 → cruise 航行 →（有亂流的班次）warn 提醒 → bump 亂流中 → calm 過後 → cruise → near 快到站
// 回 { stage, since, until, flight, map, leg, t, bump }：since／until 是這一階段的起訖（ms）；map 是這一刻的座標屬於哪座城；bump 沒有就是 null，jolts[].at 是起飛後第幾秒
export function voyage(kind, ms, epoch, { storm = false } = {}) {
  const f = flightAt(kind, ms, epoch), b = bump(f, { storm }), at = s => f.departAt + s * 1000, shut = shutAt(f);
  const L = [['arrive', f.openAt], ['board', f.openAt + ARRIVED * 1000], ['last', shut - LAST * 1000], ['closed', shut], ['depart', f.departAt], ['cruise', at(CLIMB[kind])], ...(b ? [['warn', at(b.warn)], ['bump', at(b.from)], ['calm', at(b.to)], ['cruise', at(b.to + CALM)]] : []), ['near', at(TRAVEL[kind] - NEAR[kind])]];
  let i = L.length - 1; while (i > 0 && ms < L[i][1]) i--;
  const [stage, since] = L[i];
  return { stage, since, until: L[i + 1]?.[1] ?? f.arriveAt, flight: f, ...flightLeg(f, ms), bump: b };
}
// 站上的階段（人在這座城的地面）：wait 船不在 → near 快到 → arrive → board → last → closed → depart 正在離開 → wait。next 是下一次停在這裡的那一班
export function atStation(kind, map, ms, epoch) {
  if (!BERTH[kind][map]) return null;
  const v = voyage(kind, ms, epoch), f = v.flight, n = Number(f.id.split('-')[1]); let k = n; while (flight(kind, k, epoch).from !== map || flight(kind, k, epoch).departAt <= ms) k++;
  const stage = f.from === map && ms < f.departAt ? v.stage : f.from === map && ms < f.departAt + CLIMB[kind] * 1000 ? 'depart' : f.to === map && ms >= f.arriveAt - NEAR[kind] * 1000 ? 'near' : 'wait';
  return { stage, next: flight(kind, k, epoch) };
}
// 飛空艇的影子此刻在這座城地面的哪裡：{ x, y, a, b, dir } ＝ 中心、半長、半寬（格）、長軸方向（度，東 0、北 90）；沒有影子＝ null（船在別座城、太陽太低、在雲層上）
// sun：odin-gfx-sky.mjs sunVector 的 [東, 負的高, 北]；ground：那一帶地面的高度（格，預設停靠點以下）。算的是氣囊，船身影子包在裡面
const BAG = Object.freeze({ half: 35.5, wide: 14, up: 29 }), CLOUD = 150;
export function shadowOn(map, ms, epoch, sun, ground = 0) {
  const l = flightLeg(flightAt('air', ms, epoch), ms); if (l.map !== map || !(-sun[1] > 0.17)) return null;
  const p = shipPose(l.leg, l.t, map, 'air'), k = BERTH.air[map].scale, h = p.z + BAG.up * k - ground; if (h > CLOUD) return null;
  return { x: p.x - sun[0] / -sun[1] * h, y: p.y - sun[2] / -sun[1] * h, a: BAG.half * k, b: BAG.wide * k, dir: p.heading };
}
export function inShadow(s, x, y, margin = 0) {
  if (!s) return false; const r = s.dir * Math.PI / 180, dx = x - s.x, dy = y - s.y, u = dx * Math.cos(r) + dy * Math.sin(r), v = dy * Math.cos(r) - dx * Math.sin(r);
  return (u / (s.a + margin)) ** 2 + (v / (s.b + margin)) ** 2 <= 1;
}
// 甲板能站哪裡：walk(x, y) 用畫面已經有的走路格子（odin-map-cells.mjs）。cells：露天甲板；rails：緊鄰船外的格子和面向船外的方向（0 北、逆時針到 7，同 RO 的八向）；open：正前方直到船外都沒有別的甲板擋著，看風景選這種
export const DECK = Object.freeze({ air: Object.freeze({ scene: 'airplane2', box: Object.freeze([194, 28, 256, 75]), from: Object.freeze([224, 64]) }), ship: Object.freeze({ scene: 'guild_vs3', box: SEA_CORE, from: Object.freeze([46, 36]), holes: SEA_HOLES, extensions: SEA_EXTENSIONS }) }); // holes：桅杆，和伺服器那張圖一樣（Native tools/view-spot/build.py）
export const deckKind = map => Object.keys(DECK).find(k => DECK[k].scene === map) ?? null; // 這張圖是哪一種船的甲板；不是甲板＝null
export const aboard = deckContains; // 露天甲板那一塊、不是桅杆
const DIRS = [[0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1]];
export function deckSpots(walk, deck = DECK.air) {
  const { box, extensions = [], from } = deck;
  const areas = [box, ...extensions];
  const [x0, y0, x1, y1] = [Math.min, Math.min, Math.max, Math.max].map((limit, i) => limit(...areas.map(area => area[i])));
  const key = (x, y) => y * 1000 + x, fill = (start, ok) => { const seen = new Set(start.map(c => key(...c))), q = [...start]; for (const [x, y] of q) for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!seen.has(key(x + i, y + j)) && ok(x + i, y + j)) { seen.add(key(x + i, y + j)); q.push([x + i, y + j]); } return [q, seen]; };
  const [cells, on] = fill([from], (x, y) => aboard(deck, x, y) && walk(x, y)); // 從登船後站的地方走得到的才算
  const [, off] = fill([[x0 - 2, y0 - 2]], (x, y) => x >= x0 - 2 && x <= x1 + 2 && y >= y0 - 2 && y <= y1 + 2 && !on.has(key(x, y))); // 從船外連得到的空格＝船外；甲板中間的艙房不算
  const rails = cells.flatMap(([x, y]) => { const out = DIRS.map(([i, j]) => [i, j, off.has(key(x + i, y + j))]).filter(d => d[2]); if (!out.length) return []; const sx = out.reduce((s, d) => s + d[0], 0), sy = out.reduce((s, d) => s + d[1], 0), best = DIRS.map(([i, j], n) => [(i * sx + j * sy) / Math.hypot(i, j), n]).sort((p, q) => q[0] - p[0])[0]; if (!(best[0] > 0)) return []; const [i, j] = DIRS[best[1]]; let open = true; for (let k = 1; k < 64 && open; k++) open = !on.has(key(x + i * k, y + j * k)); return [{ x, y, dir: best[1], open }]; });
  return { cells: cells.map(([x, y]) => ({ x, y })), rails };
}
