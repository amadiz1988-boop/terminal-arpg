// G8L-211 沙塵暴互動：牆真的衝過來、陣風一股一股推、坐下或躲到牆後就站得住、滿身沙要抖掉、兩人靠近跳一下靜電、路燈在沙裡暈開、最後下泥雨。
// 時刻全部由事件資料與 hash32 算出（不用亂數、不看手機時間），畫面和遊戲伺服器看同一張表（sandTable，約 1 KB），才不會「風打在左邊、人從右邊飛出去」。
// 依據（docs/weather-interact/evidence/evidence-2.md 第三節）：最後 75 秒從 150 格外走到身邊、每秒 2 格＝最後 40 格 20 秒（中控定案第 2 點）。
import { hash32 } from './odin-gfx-sky.mjs';
import { dustAir, dustWallAt, installDustWall } from './odin-gfx-dustwall.mjs';
import { smooth } from './odin-gfx-funnel.mjs';
import { JOB, installAct } from './odin-gfx-weather-act.mjs';
import { installWhiteout } from './odin-gfx-whiteout.mjs';
import { natureOf } from './odin-nature-force.mjs';
import { PEOPLE, shelterOf } from './odin-weather-act.mjs';

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, dot = (a, b) => a[0] * b[0] + a[1] * b[1];
export const SAND = Object.freeze({ reach: 150, past: 40, speed: 2, omen: 1500, sparkMs: 3000, sparkLife: 260, rainMs: 60000 });

// 時刻表：陣風直接用推人的那一份（odin-nature-force.mjs，伺服器也是照它推），所以沙幕掃過的那一刻就是人被推的那一刻
export function sandTable(e, place) {
  const n = Math.hypot(...place.wind) || 1, { peak, fade, clear } = e.phases;
  return { id: e.id, pos: [e.view.x + 0.5, e.view.y + 0.5], dir: place.wind.map(v => v / n), peak, fade, clear, gusts: (natureOf(e)?.force ?? []).filter(f => f.act === 'gust' && f.cells === 1).map(f => f.at) };
}
const along = (T, at) => dot([at[0] - T.pos[0], at[1] - T.pos[1]], T.dir);
// 牆腳碰到這個位置的時刻（撞退兩格就在這一刻，一場一次）；太前面或太後面＝null（牆走得慢，沒有撞擊感，不推）
export function hitAt(T, at) { const a = along(T, at); return a < -SAND.reach || a > SAND.past ? null : T.peak + a / SAND.speed * 1000; }
// 離現在最近的一股：{ at, wait 還有幾毫秒（負＝已經過了） }
export function gustNear(T, now) { let best = null; for (const at of T.gusts) { const wait = at - now; if (wait > 6000) break; if (!best || Math.abs(wait) < Math.abs(best.wait)) best = { at, wait }; } return best; }
// 沙幕這一刻多濃（0.3～1）：打到前 0.9 秒開始變厚，打到那一刻最濃，兩秒多散開；牆撞上來那一刻也算一股
const swell = wait => (wait > 0 ? 1 - smooth(0, 900, wait) : 1 - smooth(500, 2600, -wait));
export const gustThick = (T, now) => 0.3 + 0.7 * Math.max(swell(gustNear(T, now)?.wait ?? Infinity), swell(T.peak - now));
// 沙幕總共被風推了幾格：平常每秒 9 格，每一股再多推 12 格；一路往前不倒退
export const gustBlown = (T, now) => { let n = 9 * (now - T.peak) / 1000; for (const at of T.gusts) { if (at - 900 > now) break; n += 12 * smooth(at - 900, at + 1700, now); } return n; };
// 打到前 1.5 秒的預兆：'wall'、'gust'；null＝現在沒有要打來的
export function omenOf(T, at, now) {
  const hit = hitAt(T, at); if (hit !== null && hit - now > 0 && hit - now <= SAND.omen) return { what: 'wall', left: hit - now };
  const g = gustNear(T, now); return g && g.wait > 0 && g.wait <= SAND.omen ? { what: 'gust', left: g.wait } : null;
}
// 給玩家的一句話。站得住就不吵他
export function sandHint(T, at, now, shelter) {
  const hit = hitAt(T, at), left = hit === null ? Infinity : hit - now; if (shelter) return null;
  if (left > 0 && left <= 20000) return '沙牆來了！坐下，或躲到房子後面就不會被推走'; const o = omenOf(T, at, now); return o ? '強風！坐下或躲到牆後' : null;
}
// 環境連帶（影片依據）：lamp 路燈該多亮（沙最濃時像夜裡）、rain 泥雨（減弱期下一分鐘）、mud 玻璃水的顏色
export function sandAfter(T, now) {
  const a = T.fade + (T.clear - T.fade) * 0.35, t = (now - a) / SAND.rainMs;
  return { lamp: smooth(T.peak - 12000, T.peak + 4000, now) * (1 - smooth(T.fade, T.fade + 60000, now)), rain: t > 0 && t < 1 ? 0.35 * smooth(0, 0.2, t) * (1 - smooth(0.75, 1, t)) : 0, mud: [0.55, 0.42, 0.28] };
}
// 靜電：沙裡兩個人靠到一格半內，「啪」一下。每人一場一次、兩次至少隔 3 秒（小電光，不是全畫面的閃）。一格 3 秒，同一格裡選哪一對用 hash32
export function createSparks() {
  const used = new Set(); let slot = -1, live = null;
  return {
    step(T, people, now, inside) {
      const k = Math.floor((now - T.peak) / SAND.sparkMs); if (live && !(now - live.at >= 0 && now - live.at < SAND.sparkLife)) live = null;
      if (k === slot || k < 0) return live; slot = k; let best = null;
      const list = people.slice(0, PEOPLE).filter(p => !used.has(p.id) && inside(p));
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) { const [a, b] = [list[i], list[j]]; if (Math.hypot(a.x - b.x, a.z - b.z) > 1.5) continue; const h = hash32(T.id, 'spark', Math.min(a.id, b.id), Math.max(a.id, b.id)); if (!best || h < best.h) best = { h, a, b }; }
      if (best) { used.add(best.a.id); used.add(best.b.id); live = { at: now, h: best.h, a: { ...best.a }, b: { ...best.b } }; }
      return live;
    },
    clear() { used.clear(); live = null; slot = -1; },
  };
}
// 這一格要畫的東西（交給 installAct 的 jobs；前面的優先）。
// o：{ table, event（sandEvent 的結果）, now, hero: { x, z, ground }, people（≤24，含自己）, shed?（最近抖下來的，外面留 1 秒）, spark?, lamps?: [[x, 高, z]], solid?, calm? }
export function sandJobs({ table: T, event, now, hero, people, shed = [], spark = null, lamps = [], solid = null, calm = false }) {
  const jobs = [], wall = event && dustWallAt(event, now), dir = T.dir, soft = calm ? 0.5 : 1;
  for (const s of shed) { const t = (now - s.at) / 1000; if (t >= 0 && t < 1) jobs.push({ kind: JOB.shed, x: s.x, z: s.z, ground: s.ground, t, size: 1, amount: 0.15 + 0.25 * s.amount, seed: s.id % 9973 }); }
  if (!wall) return jobs;
  if (spark) jobs.push({ kind: JOB.spark, x: spark.a.x, z: spark.a.z, ground: spark.a.ground ?? hero.ground, dir: [spark.b.x - spark.a.x, spark.b.z - spark.a.z], t: clamp((now - spark.at) / SAND.sparkLife), size: 1, amount: 0.9 * soft, seed: spark.h % 9973 });
  const airOf = p => dustAir(event, now, [p.x, p.z])?.inside ?? 0;
  for (const p of people.slice(0, PEOPLE)) { // 每個人身邊的沙：站著往後拖，站得住的從兩旁分開
    const inside = airOf(p); if (inside < 0.15) continue;
    const g = gustNear(T, now), blow = g ? Math.exp(-(((g.wait + 250) / 700) ** 2)) : 0, held = shelterOf(p, people, dir, solid);
    if (held === 'lee') continue; // 牆後沒有風
    jobs.push({ kind: held ? JOB.part : JOB.tail, x: p.x, z: p.z, ground: p.ground ?? hero.ground, dir, t: 0.5, size: held ? 1 : 0.5 + blow, amount: inside * (held ? 0.5 + 0.5 * blow : 0.3 + 0.55 * blow) * soft, seed: p.id % 9973 });
  }
  const here = airOf(hero);
  const { lamp } = sandAfter(T, now); if (lamp > 0.02) lamps.slice(0, 8).forEach(([x, y, z], i) => jobs.push({ kind: JOB.halo, x, z, ground: y, t: 0.5, size: mix(1.2, 3.4, here), amount: lamp * mix(0.4, 0.65, here), seed: i }));
  return jobs;
}

// 整場沙塵暴怎麼畫：牆 → 每個人身邊的沙 → 一片一片掃過去的沙幕（暴風雪那套雪幕換成沙色）。o 是舞台每格那一份（鏡頭、光、霧、級數）
export const VEIL_OF_SAND = Object.freeze({ color: Object.freeze([0.8, 0.62, 0.42]), cover: 0.45, sheets: 2, flakes: 0.4, wide: 0.6, grain: Object.freeze([0.93, 0.76, 0.54]) });
export function installSand(kit) {
  const wall = installDustWall(kit), act = installAct(kit), veil = installWhiteout(kit), sparks = createSparks(); let T = null;
  const dim = f => ({ ...VEIL_OF_SAND, color: VEIL_OF_SAND.color.map((c, i) => c * mix(1, [0.7, 0.68, 0.72][i], f)), grain: VEIL_OF_SAND.grain.map(c => c * mix(1, 0.8, f)) }); // 牆剛過的那一陣最暗：地上的沙、飄過去的沙幕一起暗
  const sheet = ({ o, hero, people, groundAt, night }, air = dustAir(o.event, o.now, [hero.x, hero.z])) => ({ ...o, k: air?.inside ?? 0, center: [hero.x, hero.z], wind: T.dir, night, groundAt, people: people.slice(0, 4).map(p => [p.x, p.z]), look: dim(air?.fresh ?? 0), thick: gustThick(T, o.now), blown: gustBlown(T, o.now) });
  return {
    prepare() { wall.prepare?.(); act.prepare(); veil.prepare(); },
    lost() { wall.lost(); act.lost(); veil.lost(); }, dispose() { wall.dispose(); act.dispose(); veil.dispose(); sparks.clear(); T = null; },
    diagnostics: () => ({ wall: wall.diagnostics(), act: act.diagnostics(), veil: veil.diagnostics() }),
    // 地上那一層（人物之前）
    ground({ e, place, o, hero, people, groundAt, night }) { if (!hero) return 0; if (T?.id !== e.id) { T = sandTable(e, place); sparks.clear(); } return veil.ground(sheet({ o, hero, people, groundAt, night })); },
    // e 排好的事件、place 它站在哪往哪吹；hero／people：{ id, x, z（格子中心）, ground, sitting }
    frame({ e, place, o, hero, people, shed, lamps, solid, groundAt, night, calm }) {
      if (T?.id !== e.id) { T = sandTable(e, place); sparks.clear(); }
      const { event, now } = o, draws = wall.frame({ ...o, center: hero && [hero.x, hero.z], ground: hero?.ground ?? event.ground }); if (!hero) return draws;
      const spark = calm ? null : sparks.step(T, people, now, p => (dustAir(event, now, [p.x, p.z])?.inside ?? 0) > 0.5);
      return draws + act.frame({ ...o, jobs: sandJobs({ table: T, event, now, hero, people, shed, spark, lamps, solid, calm }) })
        + veil.frame(sheet({ o, hero, people, groundAt, night }));
    },
  };
}
