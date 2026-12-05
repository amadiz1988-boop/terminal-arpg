// G8L-211 joystick latency (12/05 user, phone 4G: 搖桿延遲很高): while the stick is held, the eye's own hero walks at once, on the page, the leg Native
// walks (#318 persistent_agent_travel.cpp explore_step: every 100 ms, the farthest of 3 cells straight ahead whose line is walkable,
// persistent_agent_explore.hpp leg), with Legacy's own walk (EntityWalk.js walkTo, the path from where the hero stands) - Legacy's joystick
// sends that same leg every 100 ms (JoystickCharacterControl.js:24-45, JoystickPollingLoop.js:13) and waits for the server's
// ZC_NOTIFY_PLAYERMOVE (Main.js:44-54). Our ack comes over HTTP + Native + the 100 ms sight flush + SSE (REPORT: about 250 ms on 4G), so
// the page does not wait: Native's own mv only says where Native is while the page walks, and pulls the hero back when it is more than DRIFT
// cells off; after the release the hero rests on Native's cell (its stop, where its last leg ended, or - Native never walked, e.g. a refusal -
// where the hold began) - walking there when near, Legacy's
// STOPMOVE snap (Entity.js onEntityStopMove) otherwise.
export const BEAT_MS = 100, LEG = 3, DRIFT = 4, NEAR = 3, SETTLE_MS = 1500;
const DX = [0, -1, -1, -1, 0, 1, 1, 1], DY = [1, 1, 0, -1, -1, -1, 0, 1]; // rAthena dirx / diry (path.cpp), dir as path.hpp:16-27

// hooks / PACKET: Legacy's packet table (the stage's NetworkManager stub) with NOTIFY_PLAYERMOVE and STOPMOVE registered; search: PathFinding.search.
export function installExplorePredict({ hooks, PACKET, Session, search, timers = globalThis }) {
  const walk = hooks.get(PACKET.ZC.NOTIFY_PLAYERMOVE), stop = hooks.get(PACKET.ZC.STOPMOVE);
  // dir: the held direction (null = none). hero: the entity the page walks (null = Native's packets drive it). last: Native's cell since (its
  // stop, or its last leg's end), halted: that was a stop. anchor: where the hold began.
  let dir = null, hero = null, last = null, halted = false, anchor = null, beat = null, settle = null;
  const path = [];
  const cell = () => [Math.round(hero.position[0]), Math.round(hero.position[1])];
  const off = (x, y) => { const [cx, cy] = cell(); return Math.max(Math.abs(cx - x), Math.abs(cy - y)); };
  const mine = () => hero !== null && hero === Session.Entity; // another base made another hero: let go
  function end() {
    timers.clearTimeout(beat); timers.clearTimeout(settle);
    dir = hero = last = anchor = beat = settle = null; halted = false;
  }
  function leg(x, y) {
    for (let k = LEG; k > 0; k--) if (search(x, y, x + DX[dir] * k, y + DY[dir] * k, 0, path) === k + 1) return k;
    return 0;
  }
  function step() {
    beat = timers.setTimeout(step, BEAT_MS);
    if (!mine()) { end(); return; }
    const [x, y] = cell(), k = leg(x, y);
    if (k) hero.walkTo(x, y, x + DX[dir] * k, y + DY[dir] * k);
  }
  // Rest on Native's cell: walk there when near, Legacy's snap otherwise (or when only the sub-cell is off).
  function rest(x, y) {
    const [cx, cy] = cell();
    if ((cx !== x || cy !== y) && off(x, y) <= NEAR) hero.walkTo(cx, cy, x, y);
    else stop({ AID: hero.GID, xPos: x, yPos: y });
  }
  hooks.set(PACKET.ZC.NOTIFY_PLAYERMOVE, pkt => {
    if (!mine()) { end(); return walk(pkt); }
    const [fx, fy, tx, ty] = pkt.MoveData;
    last = [tx, ty]; halted = false;
    if (off(fx, fy) > DRIFT) { // far off: held, Native's cell wins; released, a walk of Native's own: Legacy's again (walkTo from where the hero stands)
      if (dir === null) { end(); return walk(pkt); }
      rest(fx, fy);
    }
    if (dir !== null && beat === null) step(); // Native walks again after a stop of its own
    return undefined;
  });
  hooks.set(PACKET.ZC.STOPMOVE, pkt => {
    if (!mine() || pkt.AID !== hero.GID) { if (hero !== null && !mine()) end(); return stop(pkt); }
    timers.clearTimeout(beat); beat = null; // Native has stopped the body: so does the page, until Native walks again
    last = [pkt.xPos, pkt.yPos]; halted = true;
    rest(pkt.xPos, pkt.yPos);
    if (dir === null) end();
    return undefined;
  });
  return {
    // The stick's direction (rAthena 0..7) or null on release.
    steer(next) {
      next = Number.isInteger(next) && next >= 0 && next < 8 ? next : null;
      if (next === dir) return;
      const was = dir, walking = beat !== null;
      timers.clearTimeout(beat); beat = null;
      if (next !== null) {
        if (!mine()) { end(); hero = Session.Entity ?? null; }
        if (hero === null) return;
        anchor ??= cell();
        timers.clearTimeout(settle); settle = null;
        dir = next; step();
        return;
      }
      dir = null;
      if (!mine()) { end(); return; }
      if (!walking && halted) { rest(...last); end(); return; } // Native had already stopped the walk: its cell is the answer
      // Stop at the cell the hero is stepping into (Native stops at its own cell, USW_FIXPOS), then wait for Native's word (with none: Native's
      // body did not walk, the hold's start).
      const ahead = (p, d) => (d > 0 ? Math.ceil(p) : d < 0 ? Math.floor(p) : Math.round(p));
      const x = ahead(hero.position[0], DX[was]), y = ahead(hero.position[1], DY[was]);
      rest(x, y);
      settle = timers.setTimeout(() => { if (mine()) rest(...(last ?? anchor)); end(); }, SETTLE_MS);
    },
    diagnostics: () => ({ dir, owned: hero !== null, last, halted }),
  };
}
