// G8L-211 飛空艇上的空服員：在甲板上走動、走到乘客旁邊、點得到。只在這支手機上演，伺服器和別人都不知道；沒有自己的計時器，人物每畫一格順便算。
// 走路用城裡居民那一套（odin-town-greet.mjs findWay、onWay），畫法同大廳的守護者（odin-rbl-stage.mjs figure）。
import { heading } from './odin-town-path.mjs';
import { findWay, onWay } from './odin-town-greet.mjs';

const PACE = 330, NEAR = 2, REST = [14e3, 30e3], AGAIN = 900; // 走一格幾毫秒；停在乘客旁幾格；站多久換地方；多久重找一次路
const cells = (ax, ay, bx, by) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

// make(名字, x, y) → 人物或 null（沒有這位的圖）；me() → 乘客 [x, y]；spots() → { cells, rails }；busy() → 有人站的格子；from() → 一開始站哪（登船口進來那邊）
// hides(x, y)：站那一格會和乘客在畫面上疊在一起（同一直線上，一前一後）；招呼時走到旁邊去
export function createCrew({ from = () => [227, 60], make, drop, alive = () => true, me, walkable, high, spots, taken = () => false, hides = () => false, now = () => performance.now(), random = Math.random }) {
  let who = null, one = null, at = null, way = null, since = 0, next = 0, tried = -Infinity, visit = null, dead = null;
  const leave = () => { if (one) drop(one); one = null; way = at = null; };
  function go(left, fallback) {
    const route = goal => findWay([at.x, at.y], goal, { walkable, stop: (x, y) => !taken(x, y), ms: PACE, most: 40 });
    tried = now();
    const w = route(left) ?? (fallback && route(fallback));
    if (w?.length > 1) { way = w; since = tried; }
  }
  function pose(walking, d, s) {
    const { ACTION } = one; if (walking) { if (one.action !== ACTION.WALK) one.setAction({ action: ACTION.WALK, frame: 0, repeat: true, play: true }); one.walk.dist = s; } else if (one.action === ACTION.WALK) one.setAction({ action: ACTION.IDLE, frame: 0, repeat: true, play: true });
    one.direction = d; one.position[0] = at.x; one.position[1] = at.y; one.position[2] = high(at.x, at.y);
  }
  return {
    // 這一班是誰；換人就換圖
    set(name) { if (name === who) return; leave(); who = name; dead = null; }, leave,
    // 走到乘客旁邊；到了叫一次 there()
    visit(there = null) { visit = { there, until: now() + 25e3 }; }, away() { visit = null; },
    frame() {
      const t = now(), p = me(); if (!who || dead === who || !p) return;
      if (one && !alive(one)) one = null; // 傳送、重連時畫面把人都清掉了：原地再站回來
      if (!one && at) { one = make(who, at.x, at.y); if (!one) { dead = who; return; } }
      if (!one) { const c = spots()?.cells ?? []; if (!c.length) return; const s = c.reduce((b, q) => (cells(q.x, q.y, ...from()) < cells(b.x, b.y, ...from()) && !taken(q.x, q.y) && !hides(q.x, q.y) ? q : b)); one = make(who, s.x, s.y); if (!one) { dead = who; return; } at = { x: s.x, y: s.y, d: 4 }; next = t + 4e3; }
      let walking = false, s = 0; if (way) { const w = onWay(way, t - since, {}); Object.assign(at, { x: w.x, y: w.y, d: w.d ?? at.d }); walking = w.go; s = w.s; if (!w.go) { way = null; next = t + REST[0] + random() * (REST[1] - REST[0]); } }
      const far = cells(at.x, at.y, p[0], p[1]);
      if (visit) {
        const near = (x, y) => Math.max(0, cells(x, y, p[0], p[1]) - NEAR);
        const side = (x, y) => near(x, y) + (hides(x, y) ? 1 : 0);
        if (far <= NEAR + 0.5 && !way && !visit.moved && hides(at.x, at.y)) { visit.moved = true; go(side); }
        else if (far <= NEAR + 0.5 && !way) { at.d = heading(p[0] - at.x, p[1] - at.y); const { there } = visit; visit = null; next = t + REST[1]; there?.(); }
        else if (t > visit.until) visit = null; else if (!way && t - tried > AGAIN) go(side, near);
      } else if (!way && t > next) { const r = spots().rails, q = r[Math.floor(random() * r.length)]; next = t + AGAIN; if (q && cells(q.x, q.y, at.x, at.y) <= 16) go((x, y) => cells(x, y, q.x, q.y)); }
      else if (!way && far <= 5) at.d = heading(p[0] - at.x, p[1] - at.y); // 乘客在旁邊就看著他
      pose(walking, at.d, s);
    },
    at: () => at && [at.x, at.y], who: () => who,
  };
}
