// G8L-211 沉浸模式 第一期 (g211-odin-cinema REPORT §2, §6; 12/06 user: watching the hunt as a film, no interface added). A director that turns the
// sight events Legacy already gets (odin-rbl-feed ROUTES: act / skl / cast / gnd / out / mv, and the stage's map entry) into shots of Legacy's own
// camera. It adds no picture and no DOM, no timer and no request: each Legacy frame it writes what Legacy's camera reads —
//   Camera.angleFinal[0] (height), angleFinal[1] (turn), zoomFinal (distance)  Renderer/Camera.js:514-528 eases angle / zoom towards them,
//   Camera.setTarget (:190) with a look point                                   :503-506 eases position towards target.position.
// Upstream has no director (its player holds the camera: right drag Camera.js:384-400, wheel :421-434); what is borrowed is the camera's own
// model (goal + easing), its bounds, and its cut: a map entry or a same-map teleport puts the view where it belongs at once (Camera.init :275-282).
// Film grammar, not a reflex: one DIRECTOR STYLE per scene (STYLES), a shot is held for a minimum time (LIMITS.minShotMs), what happens meanwhile
// is merged into one pending beat (the highest ranked), a place change is a CUT (never a whip pan), a move is slow and eased (LIMITS speeds).
// Pure logic: the camera and the lookups are given (as odin-rbl-feed is given hooks), so node tests it without the vendor tree.

// Camera.update does not clamp what is written to *Final (Legacy clamps in its drag and wheel only). Outdoors every shot below is inside Legacy's
// isometric bounds as written (height 190..270 Camera.js:29-30, zoom 65..325 :26-27, :427-430); indoors Legacy's are tighter and are kept here:
// zoom x 2.5 (:139), height 220..240 (:144-149), turn -60..-25 (:132-133), entered at -40 (:301).
export const INDOOR = Object.freeze({ pitchMin: 220, pitchMax: 240, zoomMax: 162.5, yawMin: -60, yawMax: -25, yawHome: -40 });
// The anti-dizziness ceiling (REPORT §2.5). Speeds are per second: turn and height in degrees, zoom in Legacy's units, look in map cells.
// R7 (12/06 user: 「運鏡速度應該要加倍」, monsters die before a move is seen): every speed x 2, every move's time / 2 (smoothS, minShotMs, the
// rows' min, push, drift); the ration of cuts, the 30 degree rule and the pan's widest turn (panMax: an angle, not a speed) are kept.
export const LIMITS = Object.freeze({
  portrait: Object.freeze({ yaw: 40, pitch: 16, zoom: 80, look: 14, panMax: 45 }),
  landscape: Object.freeze({ yaw: 30, pitch: 14, zoom: 68, look: 14, panMax: 35 }),
  minShotMs: 1250, // a shot is held at least this long (R1 2500: films' ASL 3-5 s today, Bordwell; halved in R7, the cut ration below still holds)
  cutsPer10s: 3, // cuts are rationed (and never closer than a hold: a cut is a shot's start)
  cutYaw: 30, cutZoom: 0.25, // the 30 degree rule: a cut that changes less than this is a jump cut, so it becomes a move
  pendingTtlMs: 750, // (R7: 1500 / 2) a merged beat older than this when the shot's hold ends is dropped: the moment has passed
  smoothS: 0.3, // ease in and out of every move (critically damped)
  signatureGapMs: 20000, // a kit's signature insert (遠程／神槍手正面) is rare
  // R3 (12/06 user: a day on one map must not look the same): a style lasts at least styleMinMs; a same-map teleport after that is a new scene,
  // and with no teleport a calm moment after styleMaxMs is one. Another map always is.
  styleMinMs: 45000, styleMaxMs: 180000,
});
// FOE_FAR: a foe further than this is let go (the hero is kept, the foe is not chased). TALL_FAR: in a tall panel a foe further than this does not
// fit side by side, so the line hero - foe is laid up the screen.
// LOCK_CELLS: the hero walking to a cell this near a monster is the hero locking on (開戰 before the first blow, R7).
const LOCK_CELLS = 2, COMBAT_QUIET_MS = 4000, SWARM = 3, SWARM_WINDOW_MS = 3000, TRAVEL_CELLS = 12, TRAVEL_MS = 4000, CAST_MIN_MS = 1000, FOE_FAR = 14, TALL_FAR = 3.5;
const CRIT = 10; // rAthena e_damage_type DMG_CRITICAL (sight act.ty)
const PICKUP = 1, SIT = 2, STAND = 3; // e_damage_type 1-3 (clif_takeitem / clif_sitting): not hits
const DEAD = 1; // sight out.why (clif clr_type 1)
const HOLD_MS = 3000; // the player's own finger: the director waits this long, then goes on from the player's view

// A shot: p height, z zoom, lean (0 hero .. 1 foe: where the look point is), yaw: keep | home | side (the two-shot: the line hero - foe across
// the screen, from the nearer side: the 180 degree line) | behind (the foe up-screen) with off degrees added, via cut | move, drift deg/s,
// push zoom units/s in, down to pz, min ms held; an insert is only taken as a cut, runs max ms whatever happens, then gives the screen to `then`.
export const COMMON = Object.freeze({
  arrive: [{ id: 'establish', p: 236, z: 160, lean: 0, yaw: 'home', via: 'cut', min: 1500 }], // 換圖／補給回城: the establishing shot
  teleport: [{ id: 'relocate', p: 230, z: 140, lean: 0, yaw: 'keep', via: 'cut' }], // 蒼蠅翅膀: a cut, the same bearing, a wide still frame
  travel: [{ id: 'tracking', p: 226, z: 150, lean: 0, yaw: 'keep', via: 'move' }], // 長距離走路: a steady follow, no turn
  patrol: [{ id: 'wide', p: 224, z: 132, lean: 0, yaw: 'keep', via: 'move', drift: 6 }],
  swarm: [{ id: 'master', p: 232, z: 150, lean: 0, yaw: 'keep', via: 'move' }], // 被圍: one wide master, no retargeting
  rest: [{ id: 'rest', p: 216, z: 104, lean: 0, yaw: 'keep', via: 'move', push: 3, pz: 88 }], // 坐下回血: a slow push in
  death: [{ id: 'rise', p: 262, z: 190, lean: 0, yaw: 'keep', via: 'move', min: 2000 }], // 死亡: a slow rise to overhead
  // The kit's signature, first beat: the draw (the aim) seen from the front. Legacy's arrow flies 192 ms (Renderer/Effects/ArrowFlight.js:19-22),
  // too short to ride; a gun has no draw, so its beat is shorter.
  bowFront: [{ id: 'bow-front', p: 198, z: 70, lean: 0, yaw: 'behind', off: 180, via: 'cut', insert: true, max: 1100, then: 'engage' }],
  gunFront: [{ id: 'gun-front', p: 198, z: 70, lean: 0, yaw: 'behind', off: 180, via: 'cut', insert: true, max: 800, then: 'engage' }],
  // 法系: a push in through the cast (the magic circle), the wide on the release (the area spell seen whole).
  castPush: [{ id: 'cast-push', p: 208, z: 110, lean: 0.2, yaw: 'keep', via: 'move', push: 18, pz: 74 }],
  castWide: [{ id: 'cast-wide', p: 240, z: 170, lean: 0.8, yaw: 'keep', via: 'cut' }],
});
// One style per scene. A beat a style has no row for changes nothing (the shot goes on): that is the style.
export const STYLES = Object.freeze({
  // 古典好萊塢: establishing -> medium two-shot -> close; shot / reverse shot on the same side of the line; cuts, almost no moves.
  classic: {
    engage: [{ id: 'two-shot', p: 214, z: 96, lean: 0.5, yaw: 'side', via: 'cut' }],
    exchange: [{ id: 'reverse', p: 214, z: 90, lean: 0.3, yaw: 'side', off: -35, via: 'cut' }, { id: 'over-hero', p: 214, z: 90, lean: 0.7, yaw: 'side', off: 35, via: 'cut' }],
    crit: [{ id: 'close', p: 212, z: 70, lean: 0.6, yaw: 'side', via: 'cut' }],
    kill: [{ id: 'pull-back', p: 220, z: 124, lean: 0.1, yaw: 'keep', via: 'move' }],
  },
  // 武俠／香港動作: one fixed master for the whole exchange, so every move of the fight is seen whole; nothing reacts to a single hit.
  wuxia: {
    // R7: the two masters a distance apart (were 224 / 118 and 222 / 124): A 打完換 B is a clear push in or pull out, not a 5% drift.
    engage: [{ id: 'long-take', p: 220, z: 104, lean: 0.5, yaw: 'side', via: 'move', min: 2000 }, { id: 'long-take-2', p: 228, z: 140, lean: 0.5, yaw: 'keep', via: 'move', min: 2000 }],
  },
  // 自然紀錄片: far, still, patient: a slow push in while it hunts, a pull out after.
  nature: {
    patrol: [{ id: 'far', p: 232, z: 168, lean: 0, yaw: 'keep', via: 'move', drift: 3 }],
    // R7: the push in starts nearer (z 150 -> 132, down to 108) and the kill pulls back out to the far view (linger was 228 / 150): every hunt is
    // a clear push in, every kill a pull out, however short the fight.
    engage: [{ id: 'observe', p: 228, z: 132, lean: 0.5, yaw: 'keep', via: 'move', push: 6, pz: 108 }],
    kill: [{ id: 'linger', p: 232, z: 168, lean: 0, yaw: 'keep', via: 'move' }],
  },
});
const RANK = { arrive: 9, teleport: 9, death: 8, kill: 5, crit: 5, castWide: 5, swarm: 4, engage: 3, castPush: 3, exchange: 2, rest: 1, travel: 1, patrol: 0 };
// Calm shots, and the beats that open a fight (開戰; a mage's is the cast): an opening does not wait for a calm shot's hold (R7: a monster that
// dies in 1-2 s is gone before a calm hold is over). Every other beat waits for any hold.
const CALM = new Set(['patrol', 'rest', 'travel']), OPENS = new Set(['engage', 'castPush']);
// Beats that wait for no hold. true: the world itself has cut (the cut spends no ration). 死亡 is at once too, but a move: the slow rise.
const AT_ONCE = Object.freeze({ arrive: true, teleport: true, death: false });

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const turnTo = (from, to) => ((((to - from + 540) % 360) + 360) % 360) - 180; // shortest signed turn, degrees
// Legacy's turn that puts the map vector (dx, dy) straight up the screen (away from the camera). Camera.update's modelView is rotateX(height) x
// rotateY(turn) (Camera.js:539-540) over the world (x, -altitude, y): the ground vector that ends up along the view's depth is (-sin turn, cos turn),
// the one along the screen's right (cos turn, sin turn).
export const yawFacing = (dx, dy) => (Math.atan2(-dx, dy) * 180) / Math.PI;
// A critically damped approach (the game "smooth damp"): eases in and out, and never faster than max.
function damp(state, key, goal, max, dt) {
  const omega = 2 / LIMITS.smoothS, x = omega * dt, decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const from = state[key], change = clamp(from - goal, -max * LIMITS.smoothS, max * LIMITS.smoothS);
  const temp = (state.v[key] + omega * change) * dt;
  state.v[key] = (state.v[key] - omega * temp) * decay;
  state[key] = from + clamp((change + temp) * decay - change, -max * dt, max * dt);
}

// camera: Legacy's Camera. entity(id): a drawn entity ({ position }) or null. hero(): the hero's entity. selfId(): the hero's id in the events.
// aspect(): the panel's width / height. reduced(): prefers-reduced-motion. indoor(): Legacy's DB.isIndoor of the map. kit(): melee | bow | gun
// (the hero's weapon). mobNear(x, y, cells): the nearest monster's id within cells of the client cell (x, y), or null. random(): the style draw.
export function createImmersive({ camera, entity, hero, selfId, aspect = () => 0.46, reduced = () => false, indoor = () => false, kit = () => 'melee', mobNear = () => null, random = Math.random }) {
  let on = false, holdUntil = 0, lastTick = 0;
  let style = null, styleAt = 0, bag = [];
  let beat = 'patrol', shot = COMMON.patrol[0], shotAt = 0, pending = null, mood = 'patrol';
  const pose = { yaw: 0, pitch: 230, zoom: 125, ox: 0, oy: 0, cut: false, v: { yaw: 0, pitch: 0, zoom: 0, ox: 0, oy: 0 } }; // what the director last wrote
  const goal = { yaw: 0, pitch: 230, zoom: 125 }; // ox / oy are worked out each frame from the entities
  let foe = null, lastHit = -1e9, attackers = new Map(), dead = false, resting = false, travelUntil = 0, lastSignature = -1e9;
  const picks = {}, cuts = [];
  const look = { position: [0, 0, 0] }; // the point Legacy's camera follows instead of the hero (Camera.target)
  const counts = { shots: {}, cuts: 0, forced: 0, merged: 0, dropped: 0, demoted: 0, styles: [] };
  const limits = () => (aspect() > 1 ? LIMITS.landscape : LIMITS.portrait);
  const at = id => entity(id)?.position ?? null;
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const held = tick => tick < shotAt + (shot.min ?? LIMITS.minShotMs); // an insert (max under minShotMs) is held all its time
  const busy = (name, tick) => held(tick) && !(OPENS.has(name) && CALM.has(beat)); // 開戰 takes the screen from a calm shot at once

  // The shuffle bag: every other style once before any repeats, never the same twice running.
  function drawStyle(tick) {
    if (!bag.length) bag = Object.keys(STYLES).filter(name => name !== style);
    style = bag.splice(Math.floor(random() * bag.length), 1)[0];
    styleAt = tick;
    counts.styles.push(style);
  }
  const rows = name => STYLES[style][name] ?? COMMON[name] ?? null;
  // The same shot is not started twice running where a beat has variants: they are taken in turn.
  function pick(name) {
    const list = rows(name), key = `${style}.${name}`;
    return list ? list[(picks[key] = ((picks[key] ?? -1) + 1) % list.length)] : null;
  }
  const tall = (h, f) => aspect() < 1 && dist(h, f) > TALL_FAR;
  // The turn a shot asks for. side: the line hero - foe across the screen, seen from the side nearer to the view now; every shot of a fight then
  // stays on that side of the line (the 180 degree rule), its off degrees away at most.
  function yawOf(row) {
    if (row.yaw === 'home') return indoor() ? INDOOR.yawHome : 0;
    const h = hero()?.position, f = at(foe);
    if (row.yaw === 'keep' || !h || !f || dist(h, f) < 0.01) return pose.yaw;
    const facing = yawFacing(f[0] - h[0], f[1] - h[1]), off = row.off ?? 0;
    if (row.yaw === 'behind' || tall(h, f)) return facing + off; // a far foe in a tall panel: a high over-the-shoulder
    const side = Math.abs(turnTo(pose.yaw, facing + 90)) <= Math.abs(turnTo(pose.yaw, facing - 90)) ? 1 : -1;
    return facing + (90 + off) * side;
  }
  function cutNow(tick) {
    while (cuts.length && cuts[0] < tick - 10000) cuts.shift();
    return cuts.length < LIMITS.cutsPer10s;
  }
  // The zoom that keeps hero and foe side by side in the frame, from Legacy's projection: vFov 15 (Renderer.js:125) shows 2 * tan(7.5 deg) =
  // 0.1317 x zoom units up the screen, x the panel's aspect across it. Laid up the screen (tall) a row's own zoom already holds both.
  function fit(row) {
    const h = hero()?.position, f = at(foe);
    if (!row.lean || !h || !f || dist(h, f) > FOE_FAR || tall(h, f)) return row.z;
    return Math.max(row.z, (dist(h, f) + 3) / (0.1317 * Math.min(aspect(), 1.6)));
  }
  // Start a beat's shot now (world: by a cut that spends no ration: the world's own, or the end of an insert). A cut is taken only if the ration allows it and it changes enough (30 degree rule); otherwise it is a move, and a move
  // that would have to turn further than panMax keeps its bearing instead (the look point alone goes over): nothing is ever whipped round.
  function start(name, tick, world = false) {
    const row = pick(name);
    if (!row) return false;
    const still = reduced(); // 減少動態: no cut but the world's own; the frame holds turn and height still
    if (row.insert && (reduced() || !cutNow(tick))) return false; // an insert that cannot cut in is not taken at all
    beat = name; shot = row; shotAt = tick;
    counts.shots[`${style}.${row.id}`] = (counts.shots[`${style}.${row.id}`] ?? 0) + 1;
    goal.pitch = row.p;
    goal.zoom = fit(row);
    let yaw = yawOf(row);
    const turn = turnTo(pose.yaw, yaw);
    let cut = world || (row.via === 'cut' && !still && cutNow(tick)
      && (Math.abs(turn) >= LIMITS.cutYaw || Math.abs(goal.zoom - pose.zoom) / pose.zoom >= LIMITS.cutZoom));
    if (!cut && Math.abs(turn) > limits().panMax) {
      if (!still && cutNow(tick)) cut = true;
      else { yaw = pose.yaw; counts.demoted++; }
    }
    goal.yaw = pose.yaw + turnTo(pose.yaw, yaw);
    if (cut) {
      if (world) counts.forced++; else cuts.push(tick);
      counts.cuts++;
      pose.yaw = goal.yaw; pose.pitch = goal.pitch; pose.zoom = goal.zoom; pose.cut = true;
      Object.assign(pose.v, { yaw: 0, pitch: 0, zoom: 0, ox: 0, oy: 0 });
    }
    return true;
  }
  // A beat asks for the screen. While the shot on it is still inside its hold, the beat waits in the one pending slot (the higher rank stays).
  function want(name, tick) {
    if (!rows(name)) return;
    if (Object.hasOwn(AT_ONCE, name)) { pending = null; start(name, tick, AT_ONCE[name]); return; }
    if (busy(name, tick)) {
      if (pending) counts.merged++;
      if (!pending || RANK[name] >= RANK[pending.name]) pending = { name, at: tick };
      return;
    }
    start(name, tick);
  }
  // 開戰 of a ranged kit: the front shot first, when the screen is free for a cut and the kit's last one is long enough ago.
  function signature(tick) {
    const name = { bow: 'bowFront', gun: 'gunFront' }[kit()];
    if (busy('engage', tick) || tick < lastSignature + LIMITS.signatureGapMs || !start(name, tick)) return false;
    lastSignature = tick;
    return true;
  }

  return {
    // The switch. Off gives the hero back as the camera's target; the stage then puts Legacy's view back as a map entry does (Camera.init).
    set(value, tick = Date.now()) {
      if (Boolean(value) === on) return;
      on = Boolean(value);
      if (!on) { if (hero()) camera.setTarget(hero()); return; }
      Object.assign(pose, { yaw: camera.angleFinal[1], pitch: camera.angleFinal[0], zoom: camera.zoomFinal, ox: 0, oy: 0, cut: false });
      Object.assign(pose.v, { yaw: 0, pitch: 0, zoom: 0, ox: 0, oy: 0 });
      Object.assign(goal, { yaw: pose.yaw, pitch: pose.pitch, zoom: pose.zoom });
      lastTick = tick; holdUntil = 0; foe = null; attackers = new Map(); dead = resting = false; pending = null; lastHit = -1e9; travelUntil = 0;
      drawStyle(tick);
      start('patrol', tick);
      shotAt = tick - LIMITS.minShotMs; // switching on is not a shot to be held: the first beat may take the screen at once
    },
    on: () => on,
    // A map entry (the stage's onLoad, after Camera.init). Another map is a new scene: the establishing shot, and a new style. The same map again is
    // a teleport (蒼蠅翅膀): a cut on the same bearing, and a new style once this one has had styleMinMs. Teleports in a burst are that one still
    // frame again and again (the same bearing, height and zoom): only the place changes under it.
    map(tick = Date.now(), teleport = false) {
      if (!on) return;
      foe = null; attackers = new Map(); dead = resting = false; lastHit = -1e9; travelUntil = 0;
      if (!teleport || tick - styleAt >= LIMITS.styleMinMs) drawStyle(tick);
      want(teleport ? 'teleport' : 'arrive', tick);
    },
    hold(tick = Date.now()) { holdUntil = tick + HOLD_MS; },
    // One sight event, as the feed got it (only ids, types and cells are read).
    event(event, tick = Date.now()) {
      if (!on) return;
      const self = selfId();
      if (event.e === 'out') attackers.delete(event.id);
      if (event.e === 'act' || event.e === 'skl') {
        const mine = event.s === self, atMe = event.t === self;
        if (event.e === 'act' && event.ty >= PICKUP && event.ty <= STAND) { // 撿東西: nothing (the shot goes on); 坐下／站起: the rest shot
          if (mine) resting = event.ty === SIT;
          return;
        }
        if (mine === atMe) return; // others' fights, and the hero's skill on itself (a buff is not a fight)
        const other = mine ? event.t : event.s, fresh = tick - lastHit > COMBAT_QUIET_MS;
        lastHit = tick; resting = false;
        if (mine && pending?.name === 'castPush') pending = null; // the cast it waited to show is over
        if (mine && event.e === 'skl' && shot.id === 'cast-push') { want('castWide', tick); return; } // the release
        if (atMe) attackers.set(other, tick);
        const swarmed = mood === 'swarm'; // 被圍: the one master stays; no blow retargets or cuts in
        if (fresh || !at(foe) || (mine && other !== foe)) { // 開戰／A 打完換 B: a new foe is a new two-shot (a new line)
          foe = other;
          if (!swarmed && !(mine && signature(tick))) want('engage', tick);
        } else if (!swarmed && atMe && other === foe) want('exchange', tick);
        if (!swarmed && mine && event.ty === CRIT) want('crit', tick);
      } else if (event.e === 'out' && event.id === self && event.why === DEAD) { dead = true; want('death', tick); }
      else if (event.e === 'out' && event.id === foe) {
        foe = null;
        if (event.why === DEAD) want('kill', tick);
      } else if (event.e === 'cast' && event.s === self && event.ms >= CAST_MIN_MS) { // 詠唱: the fight is on until the cast is over
        if (event.t && event.t !== self) foe = event.t;
        lastHit = tick + event.ms;
        want('castPush', tick);
      } else if (event.e === 'gnd' && event.s === self && shot.id === 'cast-push') want('castWide', tick); // a ground spell's release
      else if (event.e === 'mv' && event.id === self) {
        if (Math.hypot(event.tx - event.fx, event.ty - event.fy) >= TRAVEL_CELLS) travelUntil = tick + TRAVEL_MS; // 長距離走路
        // 鎖定 (R7): the walk ends next to a monster. The event's cells are the server's; the walk's own vector from where the hero stands is not.
        const h = hero()?.position, lock = h && !dead ? mobNear(h[0] + event.tx - event.fx, h[1] + event.ty - event.fy, LOCK_CELLS) : null;
        if (lock && (tick - lastHit > COMBAT_QUIET_MS || lock !== foe)) {
          foe = lock; lastHit = tick;
          if (mood !== 'swarm' && !signature(tick)) want('engage', tick);
        }
      }
    },
    // Each Legacy frame, before Camera.update.
    frame(tick) {
      const dt = clamp((tick - lastTick) / 1000, 0, 0.1);
      lastTick = tick;
      const h = hero();
      if (!on || !h) return;
      if (tick < holdUntil) { // the player's view: remember it, write nothing
        if (shot.insert) { shot = rows('patrol')[0]; beat = 'patrol'; }
        pose.yaw = goal.yaw = camera.angleFinal[1]; pose.zoom = goal.zoom = camera.zoomFinal; pose.pitch = goal.pitch = camera.angleFinal[0];
        return;
      }
      const fighting = tick - lastHit <= COMBAT_QUIET_MS;
      for (const [id, seen] of attackers) if (tick - seen > SWARM_WINDOW_MS) attackers.delete(id);
      // What the moment is, apart from single events: it takes the screen when the shot on it has had its hold and nothing waits (below).
      mood = dead ? 'death' : attackers.size >= SWARM ? 'swarm' : fighting ? 'fight' : resting ? 'rest' : tick < travelUntil ? 'travel' : 'patrol';
      // 同圖久戰: no teleport came; the first calm moment after styleMaxMs is a new scene.
      if (mood === 'patrol' && tick - styleAt >= LIMITS.styleMaxMs && !held(tick)) { drawStyle(tick); start('patrol', tick); }
      if (tick >= shotAt + shot.max) { // an insert (it alone has a max) has run its time: the fight has the screen, or a weightier beat that came inside it (a kill, a critical)
        const waiting = pending;
        pending = null;
        if (!(waiting && RANK[waiting.name] >= RANK.kill && start(waiting.name, tick, true))) start(shot.then, tick, true);
      } else if (!held(tick)) {
        if (pending) {
          const { name, at: asked } = pending;
          pending = null;
          if (tick - asked <= LIMITS.pendingTtlMs || name === 'engage') start(name, tick); else counts.dropped++; // the fight it opens is still on (a hold is no longer than the quiet that ends one)
        } else if (beat !== mood) start(mood, tick); // 'fight' has no shot of its own: the beats of the fight have the screen
      }
      const limit = limits(), still = reduced();
      if (shot.drift) goal.yaw += shot.drift * dt;
      goal.zoom = shot.push ? Math.max(shot.pz, goal.zoom - shot.push * dt) : fit(shot);
      // The look point, as an offset from the hero towards the foe (lean). A foe further than FOE_FAR is let go: the hero is kept.
      const p = h.position, f = at(foe), near = f && dist(p, f) <= FOE_FAR;
      const gx = near ? (f[0] - p[0]) * shot.lean : 0, gy = near ? (f[1] - p[1]) * shot.lean : 0;
      if (pose.cut) { pose.ox = gx; pose.oy = gy; } // a cut lands whole
      else {
        damp(pose, 'yaw', goal.yaw, still ? 0 : limit.yaw, dt);
        damp(pose, 'pitch', goal.pitch, still ? 0 : limit.pitch, dt);
        damp(pose, 'zoom', goal.zoom, limit.zoom, dt);
        damp(pose, 'ox', gx, limit.look, dt);
        damp(pose, 'oy', gy, limit.look, dt);
      }
      if (indoor()) {
        pose.pitch = clamp(pose.pitch, INDOOR.pitchMin, INDOOR.pitchMax);
        pose.zoom = Math.min(pose.zoom, INDOOR.zoomMax);
        pose.yaw = clamp(pose.yaw, INDOOR.yawMin, INDOOR.yawMax);
      }
      // Past half a turn both the view and its goal step back a whole turn, as Legacy's own drag does (Camera.js:386-392).
      const wrap = pose.yaw > 180 ? -360 : pose.yaw < -180 ? 360 : 0;
      if (wrap) { pose.yaw += wrap; goal.yaw += wrap; camera.angle[1] += wrap; }
      camera.angleFinal[0] = pose.pitch; camera.angleFinal[1] = pose.yaw; camera.zoomFinal = pose.zoom;
      look.position[0] = p[0] + pose.ox; look.position[1] = p[1] + pose.oy; look.position[2] = p[2];
      if (camera.target !== look) camera.setTarget(look);
      if (pose.cut) { // a cut: Legacy's own easing is stepped over (angle, zoom and position are put where their goals are, as Camera.init does)
        camera.angle[0] = pose.pitch; camera.angle[1] = pose.yaw; camera.zoom = pose.zoom;
        camera.position[0] = -look.position[0]; camera.position[1] = -look.position[1]; camera.position[2] = look.position[2];
        pose.cut = false;
      }
    },
    diagnostics: () => ({ on, style, beat, shot: shot.id, mood, foe, pending: pending?.name ?? null, ...counts }),
  };
}
