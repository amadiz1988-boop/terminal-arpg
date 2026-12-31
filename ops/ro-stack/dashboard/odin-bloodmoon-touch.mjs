// G8L-211 血月互動：全食時離開燈光、停下 10 秒，眼睛適應後滿天星星和銀河才慢慢出來；走回燈下就看不見。暗處的人只剩輪廓。
// 只有畫面，不推人、不請求、沒有計時器；時刻由事件的 phases 算，每人同一刻。依據見 docs/g211/sky-interact/bloodmoon.md。
import { MAX_PEOPLE, createEye, createStars, createTick, lampAt, lineAt, mix, reactions, smooth } from './odin-sky-touch.mjs';

export const BLOOD = Object.freeze({
  hold: 0.72, eyeS: 10, stillMs: 600, step: 0.15, // 高峰一開始遮多少、眼睛適應幾秒、停下多久才算停、移動幾格算在走
  body: 0.24, stars: 0.32, lift: 0.18, spread: 14e3, // 暗處的人剩幾成亮、還沒適應時看得到幾成星、適應後地面看起來亮多少、大家抬頭前後差多久
});
export function bloodClock(event, ms) { // strength、leaving 可以直接交給 odin-sky-wonders.mjs；deep：月光變暗變紅多少；from：全食開始
  const p = event.phases, mid = (p.peak + p.fade) / 2, strength = lineAt(ms, [[p.warn, 0], [p.peak, BLOOD.hold], [mid, 1], [p.fade, BLOOD.hold], [p.clear, 0]]);
  return { strength, leaving: ms > mid, deep: smooth(0.3, 0.62, strength), from: p.warn + (p.peak - p.warn) * 0.62 / BLOOD.hold };
}
// i：{ ms, event, hero: { x, z }, people: [{ id, x, z }], lamps: [[x, z, 照多遠]], moon 月亮方向（銀河從它旁邊升起；省略＝北）, level, reduced }
export function createBloodmoon() {
  const eye = createEye({ need: BLOOD.eyeS }), tick = createTick(), bodies = new Map(); let held = null, spot = null, movedAt = -Infinity;
  return { clear() { eye.clear(); tick.clear(); bodies.clear(); held = spot = null; movedAt = -Infinity; },
    step(i) {
      const { event: e, ms, hero } = i; if (!e || ms < e.phases.warn || ms >= e.phases.clear) { this.clear(); return null; }
      if (held !== e.id) { this.clear(); held = e.id; }
      const { from: last, dt } = tick.step(ms), c = bloodClock(e, ms), lamp = lampAt(i.lamps, hero.x, hero.z); if (!spot || Math.hypot(hero.x - spot[0], hero.z - spot[1]) > BLOOD.step) { if (spot) movedAt = ms; spot = [hero.x, hero.z]; }
      const seen = eye.step(dt, ms - movedAt >= BLOOD.stillMs && c.deep > 0.5, lamp) * c.deep, full = i.level < 4, people = (i.people ?? []).slice(0, MAX_PEOPLE);
      bodies.clear(); if (full && c.deep > 0) for (const p of people) bodies.set(p.id, mix(1, mix(BLOOD.body, 1, Math.min(1, lampAt(i.lamps, p.x, p.z) * 1.8)), c.deep)); // 燈下照常、暗處只剩輪廓
      return { ms, ...c, eye: seen, lamp, stars: full ? c.deep * mix(BLOOD.stars, 1, seen) : 0, milky: full ? smooth(0.15, 1, seen) : 0, bodies, lift: 1 + BLOOD.lift * seen, shadow: 1 - c.deep, insects: 1 - c.deep, // 影子：全食時沒有；蟲聲退掉只剩風
        turn: i.moon ? Math.atan2(i.moon[0], i.moon[2]) * 180 / Math.PI : 0, moon: i.moon ?? null, level: i.level, reacts: reactions(people, `${e.id}red`, c.from, BLOOD.spread, last, ms, 'look') };
    } };
}
export function installBloodmoon(kit) {
  const logic = createBloodmoon(), stars = createStars(kit);
  return { step(i) { const o = logic.step(i); if (o && i.level < 4) { stars.warm(); } return o; }, // 事件一開始就先編好
     clear: () => logic.clear(), sky: (o, view, proj) => (o ? stars.draw(view, proj, o.stars, o.milky, o.level > 2 ? 0.5 : 1, o.turn, o.moon) : 0), // 角色畫完之後
    free() { stars.free(); logic.clear(); }, lost: () => stars.lost(), diagnostics: () => ({ ready: !stars.busy, stars: stars.draws }) };
}
