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

// FOE_FAR: a foe further than this is let go (the hero is kept, the foe is not chased). TALL_FAR: in a tall panel a foe further than this does not
// fit side by side, so the line hero - foe is laid up the screen.
// LOCK_CELLS: the hero walking to a cell this near a monster is the hero locking on (開戰 before the first blow, R7).
const LOCK_CELLS = 2, COMBAT_QUIET_MS = 4000, SWARM = 3, SWARM_WINDOW_MS = 3000, TRAVEL_CELLS = 12, TRAVEL_MS = 4000, CAST_MIN_MS = 1000, FOE_FAR = 14, TALL_FAR = 3.5;
const CRIT = 10; // rAthena e_damage_type DMG_CRITICAL (sight act.ty)
const PICKUP = 1, SIT = 2, STAND = 3; // e_damage_type 1-3 (clif_takeitem / clif_sitting): not hits
const DEAD = 1; // sight out.why (clif clr_type 1)
const HOLD_MS = 3000; // the player's own finger: the director waits this long, then goes on from the player's view
import { INDOOR, LIMITS, COMMON, STYLES, COMBO_MODE, MELEE, HOPS, EXECUTIONS, KIT_EXECUTIONS, EXEC_LOOK, INSERTS, KIT_INSERTS, INSERT, SAFE, screenOf, inSafe, yawFacing, eyeProjection } from './odin-immersive-shots.mjs';
export { INDOOR, LIMITS, COMMON, STYLES, COMBO_MODE, MELEE, HOPS, EXECUTIONS, KIT_EXECUTIONS, EXEC_LOOK, INSERTS, KIT_INSERTS, INSERT, SAFE, screenOf, yawFacing, eyeProjection } from './odin-immersive-shots.mjs';
// 包 2 (R16b / R17, §3.4 近戰組・法系組; 12/07 user: 法師和弓手現在都能掛機了，都可以做了): every kit its own hops and its own executions, the same
// engine, the same rules (rhythm, prediction, density, ration, abort). A blade's foe is a cell or two away: its hops are lower and lay the line
// more across the screen (the blows seen side on). A caster works from range and its spells cover ground: its hops are higher and wider.
export const KIT_HOPS = Object.freeze({
  gun: HOPS, bow: HOPS,
  melee: Object.freeze([
    Object.freeze({ id: 'hop-lowL', off: 68, p: 205, z: 82, lean: 0.5 }), Object.freeze({ id: 'hop-lowR', off: -68, p: 205, z: 82, lean: 0.5 }),
    Object.freeze({ id: 'hop-back', off: 18, p: 214, z: 94, lean: 0.5 }), Object.freeze({ id: 'hop-crane', off: 8, p: 228, z: 124, lean: 0.5 }),
    // R22 (the user's quote 1: 架在人物的肩膀上，或者是他的左後方，看得到他的手部在戰鬥): close over the left shoulder, low, the blows seen from behind.
    Object.freeze({ id: 'hop-shoulder', off: 22, p: 206, z: 74, lean: 0.4 }),
  ]),
  magic: Object.freeze([
    Object.freeze({ id: 'hop-staffL', off: 30, p: 212, z: 100, lean: 0.4 }), Object.freeze({ id: 'hop-staffR', off: -30, p: 212, z: 100, lean: 0.4 }),
    Object.freeze({ id: 'hop-flank', off: 56, p: 214, z: 118, lean: 0.5 }), Object.freeze({ id: 'hop-arena', off: 14, p: 230, z: 144, lean: 0.5 }),
  ]),
});
// The bow's (正面拉弓 -> 命中, 順箭, 鷹眼), the blade's (斜劈, 剪影, 壓頂), the caster's (天降, 逆光, 拉焦點名); the split is every kit's fourth.
// The kinds whose bars slam shut on the kill and open on the next view (the cut hidden in the dark, as the slash does).
const SHUTS = new Set(['slash', 'hawk', 'crush', 'skyfall']);
const RANK = { arrive: 9, teleport: 9, death: 8, kill: 5, crit: 5, castWide: 5, swarm: 4, engage: 3, castPush: 3, exchange: 2, rest: 1, travel: 1, patrol: 0 };
// Calm shots, and the beats that open a fight (開戰; a mage's is the cast): an opening does not wait for a calm shot's hold (R7: a monster that
// dies in 1-2 s is gone before a calm hold is over). Every other beat waits for any hold.
const CALM = new Set(['patrol', 'rest', 'travel']), OPENS = new Set(['engage', 'castPush']);
// Beats that wait for no hold. true: the world itself has cut (the cut spends no ration). 死亡 is at once too, but a move: the slow rise.
const AT_ONCE = Object.freeze({ arrive: true, teleport: true, death: false });

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const turnTo = (from, to) => ((((to - from + 540) % 360) + 360) % 360) - 180; // shortest signed turn, degrees
// A critically damped approach (the game "smooth damp"): eases in and out, and never faster than max.
function damp(state, key, goal, max, dt) {
  const omega = 2 / LIMITS.smoothS, x = omega * dt, decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const from = state[key], change = clamp(from - goal, -max * LIMITS.smoothS, max * LIMITS.smoothS);
  const temp = (state.v[key] + omega * change) * dt;
  state.v[key] = (state.v[key] - omega * temp) * decay;
  state[key] = from + clamp((change + temp) * decay - change, -max * dt, max * dt);
}

// camera: Legacy's Camera. entity(id): a drawn entity ({ position }) or null. hero(): the hero's entity. selfId(): the hero's id in the events.
// aspect(): the panel's width / height. reduced(): prefers-reduced-motion. indoor(): Legacy's DB.isIndoor of the map. kit(): melee | bow | gun |
// magic (the hero's weapon). mobNear(x, y, cells): the nearest monster's id within cells of the client cell (x, y), or null. random(): the style draw.
// 包 1: classOf(id): a monster's class (the prediction is per class). fx(kind, data): the overlay (odin-film.mjs through the stage): shot / kill /
// crit / bars / barsOut / shut / hold / snap / splitEnd / abort. density(): low | mid | high (how often an execution may come). hpLow():
// the hero is under COMBO_MODE.hpLow of its HP. boss(cls): a boss / MVP class (its kill always gets an execution). hide(id, on): hide an entity
// for one still (Legacy's own hideEntity, Renderer/Entity/EntityRender.js:336, as its first person hides the hero, Camera.js:444).
// R22: mobNear(x, y, cells, min, except): min cells at least, ids in the Set except left out. eye(id): an entity's eye height in map units.
export function createImmersive({ camera, entity, hero, selfId, aspect = () => 0.46, reduced = () => false, indoor = () => false, kit = () => 'melee', mobNear = () => null, random = Math.random,
  classOf = () => 0, fx = () => {}, density = () => 'mid', hpLow = () => false, boss = () => false, hide = () => {}, eye = () => 1.4, panel = () => null }) {
  let on = false, holdUntil = 0, lastTick = 0;
  let style = null, styleAt = 0, bag = [];
  let beat = 'patrol', shot = COMMON.patrol[0], shotAt = 0, pending = null, mood = 'patrol';
  const pose = { yaw: 0, pitch: 230, zoom: 125, ox: 0, oy: 0, oz: 0, cut: false, v: { yaw: 0, pitch: 0, zoom: 0, ox: 0, oy: 0 } }; // what the director last wrote
  const goal = { yaw: 0, pitch: 230, zoom: 125 }; // ox / oy are worked out each frame from the entities
  let foe = null, lastHit = -1e9, attackers = new Map(), dead = false, resting = false, travelUntil = 0, lastSignature = -1e9;
  const picks = {}, cuts = [];
  const look = { position: [0, 0, 0] }; // the point Legacy's camera follows instead of the hero (Camera.target)
  const counts = { shots: {}, cuts: 0, forced: 0, merged: 0, dropped: 0, demoted: 0, styles: [], execs: {}, inserts: {}, reframes: 0 };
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
    if (pose.pitch < 190 || pose.zoom < 65) world = true; // R22: from an eye of its own (an insert cut short, by a death): a move would draw the way out of Legacy's bounds, a cut leaves it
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
      counts.cuts++; cutAt = tick;
      pose.yaw = goal.yaw; pose.pitch = goal.pitch; pose.zoom = goal.zoom; pose.cut = true;
      Object.assign(pose.v, { yaw: 0, pitch: 0, zoom: 0, ox: 0, oy: 0 });
    }
    return true;
  }
  // A beat asks for the screen. While the shot on it is still inside its hold, the beat waits in the one pending slot (the higher rank stays).
  function want(name, tick) {
    if (!rows(name)) return;
    if (ins) { if (!Object.hasOwn(AT_ONCE, name)) return; endIns(tick, true); } // R22: an insert ends as it ends (insEvent); only the world cuts it short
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
    const name = { bow: 'bowFront', gun: 'gunFront' }[kitIs()];
    if (busy('engage', tick) || tick < lastSignature + LIMITS.signatureGapMs || !start(name, tick)) return false;
    lastSignature = tick;
    return true;
  }

  // ---- 包 1 連殺模式 ----
  const rhythm = { kills: [], wings: [] }; // ticks, kept while off too: the mode is known the moment it is switched on
  const firstShot = new Map(), ttk = new Map(), combos = { foe: null, n: 0, at: -1e9 }; // foe -> first shot; class -> recent first shot -> kill ms
  let ins = null, insEnd = -1e9, insFoe = null; const insLast = {}; // R22: the insert on the screen; the last one's end; each kind's last start
  let fast = false, fastSince = 0, hop = null, exec = null, lastExec = -1e9, chain = { n: 0, at: -1e9 }, kickAt = -1e9, punch = { at: -1e9, amp: 0, ms: 1 }, hidden = null;
  // R22 (中控 12/08: the three kinds by how the hero really fights): the hero's cast or ground spell makes it a caster's, whatever it holds
  // (150123, a mage bare-handed, casting: the blade's shots on the public site); its plain blow gives it back to its weapon (kit(): a bow, a
  // gun, a rod, else a blade's).
  let way = null;
  const kitIs = () => way ?? kit();
  const bags = {}, kitNow = () => (Object.hasOwn(KIT_EXECUTIONS, kitIs()) ? kitIs() : 'melee');
  const blade = () => kitNow() === 'melee';
  const bagOf = name => (bags[`${name}.${kitNow()}`] ??= { bag: [], last: null }); // each kit its own bags (its own kinds)
  const GOD_FOV = 15, FACE_FOV = 30; // Legacy's own: vFov 15 (Renderer.js:125), 30 its third person (Camera.js:452-465)
  const optic = { fov: GOD_FOV, dof: { mode: 0, a: null, b: null, rack: 0, strength: 0 }, damage: 1 }; // what the stage applies after each frame()
  const lerp2 = (a, b, s) => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];
  const unit = x => clamp(x, 0, 1), smooth = x => { const u = unit(x); return u * u * (3 - 2 * u); }, pulse = (since, ms) => (since >= 0 && since < ms ? Math.sin((Math.PI * since) / ms) : 0);
  const keep = (list, value, n) => { list.push(value); while (list.length > n) list.shift(); };
  const middle = list => { const s = [...list].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
  // A shuffle bag that never gives the same twice running (across refills too).
  function drawFrom(state, list) {
    if (!state.bag.length) state.bag = list.filter(x => x !== state.last || list.length === 1);
    state.last = state.bag.splice(Math.floor(random() * state.bag.length), 1)[0];
    return state.last;
  }
  function rhythmFast(tick) {
    const k = rhythm.kills.slice(-4), gaps = k.slice(1).map((t, i) => t - k[i]);
    return (gaps.length === 3 && middle(gaps) <= (blade() ? MELEE.killGapMs : COMBO_MODE.killGapMs)) || rhythm.wings.filter(t => t > tick - COMBO_MODE.wingsWindowMs).length >= COMBO_MODE.wings;
  }
  const predicted = cls => { const list = ttk.get(cls) ?? []; return list.length >= COMBO_MODE.predictMin && middle(list) <= COMBO_MODE.predictMs; };
  const cutsIn10 = tick => { while (cuts.length && cuts[0] < tick - 10000) cuts.shift(); return cuts.length; };
  // A cut of the long take (world: the world's own — a landing, a still — spends no ration). ox / oy: the look point from the hero.
  function cutTo(id, yaw, pitch, zoom, ox, oy, tick, world) {
    shot = { id }; shotAt = tick; beat = 'combo';
    counts.shots[`combo.${id}`] = (counts.shots[`combo.${id}`] ?? 0) + 1;
    if (world) counts.forced++; else cuts.push(tick);
    counts.cuts++; cutAt = tick;
    pose.yaw = goal.yaw = pose.yaw + turnTo(pose.yaw, yaw); pose.pitch = goal.pitch = pitch; pose.zoom = goal.zoom = zoom; pose.ox = ox; pose.oy = oy; pose.oz = 0; pose.cut = true;
    Object.assign(pose.v, { yaw: 0, pitch: 0, zoom: 0, ox: 0, oy: 0 });
  }
  const unhide = () => { if (hidden !== null) { hide(hidden, false); hidden = null; } };
  // A landing: this hop's composition, cut in on the last hop's bearing (the first target, when it comes, sets the bearing: aimHop).
  // R20: the 2nd and 3rd landing of a run keep the run's composition, bearing and push (hop.at: the run's start; hop.land: this landing).
  function startHop(tick) {
    if (!hop) fastSince = tick;
    optic.dof = { mode: 0, a: null, b: null, rack: 0, strength: 0 };
    if (hop && hop.n < COMBO_MODE.holdHops && KIT_HOPS[kitNow()].includes(hop.comp)) { // the same kit's run (another kit: its own compositions)
      hop = { ...hop, n: hop.n + 1, land: tick, foe: null };
      const push = Math.max(1 - COMBO_MODE.pushMax, 1 - (COMBO_MODE.pushPerS * (tick - hop.at)) / 1000); // the run's push goes on (fastFrame's line)
      cutTo(hop.comp.id, hop.yf + hop.comp.off, hop.comp.p, hop.comp.z * push, 0, 0, tick, true); // the teleport's own cut, the composition unchanged
      return;
    }
    const hops = KIT_HOPS[kitNow()], id = drawFrom(bagOf('hop'), hops.map(row => row.id)), comp = hops.find(row => row.id === id);
    const yf = hop ? hop.yf : pose.yaw - comp.off;
    hop = { at: tick, land: tick, n: 1, comp, yf, set: false, foe: null };
    cutTo(comp.id, yf + comp.off, comp.p, comp.z, 0, 0, tick, true);
  }
  // R21: a blade's next composition (a kill, a new foe, holdMaxMs), on the bearing it has; the frame moves to it unless it was cut in.
  function bladeComp(tick, force = false) { // (entered by a kill: the quit counts from that kill; by the switch or a landing: startHop timed it)
    const hops = KIT_HOPS[kitNow()], id = drawFrom(bagOf('hop'), hops.map(row => row.id)), comp = hops.find(row => row.id === id);
    const yf = hop ? hop.yf : pose.yaw - comp.off;
    hop = { at: tick, land: tick, n: COMBO_MODE.holdHops, comp, yf, set: true, foe: null };
    optic.dof = { mode: 0, a: null, b: null, rack: 0, strength: 0 };
    if (force) { cutTo(comp.id, yf + comp.off, comp.p, comp.z, 0, 0, tick, true); return; } // R22: the hard cut back from an insert
    if (!reduced() && cutsIn10(tick) === 0) { cutTo(comp.id, yf + comp.off, comp.p, comp.z, 0, 0, tick, false); return; }
    shot = { id: comp.id }; shotAt = tick; beat = 'combo';
    counts.shots[`combo.${comp.id}`] = (counts.shots[`combo.${comp.id}`] ?? 0) + 1;
    if (Math.abs(turnTo(pose.yaw, yf + comp.off)) > limits().panMax || reduced()) { hop.yf = pose.yaw - comp.off; counts.demoted++; } // never whipped round
  }
  // R21: a blade's new foe lays the line hero -> foe up the screen by a move (inside LIMITS), when it is off by the 30 degree rule or more.
  function bladeAim(foeId) {
    const h = hero()?.position, f = at(foeId);
    if (!h || !f || dist(h, f) < 0.01 || reduced()) return;
    const yf = yawFacing(f[0] - h[0], f[1] - h[1]), turn = turnTo(hop.yf, yf);
    if (Math.abs(turn) >= LIMITS.cutYaw) hop.yf += clamp(turn, -limits().panMax, limits().panMax);
  }
  function aimHop(foeId, tick) {
    if (!hop) return;
    const first = !hop.set; // the run's first target sets its bearing; a later one (R22) may only be framed
    hop.set = true;
    const h = hero()?.position, f = at(foeId);
    if (!h || !f || tick - hop.land > COMBO_MODE.settleMs || dist(h, f) < 0.01) return; // late: the bearing stays (nothing turns inside a hop)
    const yf = yawFacing(f[0] - h[0], f[1] - h[1]), turn = first && Math.abs(turnTo(pose.yaw, yf + hop.comp.off)) >= LIMITS.cutYaw;
    // R22 第 7 點: a foe come out of the safe box (it shows a beat after the landing) is cut to as well: the frame then holds both at once
    // (frameBoth on a cut), not after a glide at the look ceiling with one of them off the screen.
    if (!turn && framed(h, f)) return;
    if (turn) hop.yf = yf;
    cutTo(hop.comp.id, turn ? yf + hop.comp.off : pose.yaw, hop.comp.p, pose.zoom, pose.ox, pose.oy, tick, true); // part of the landing's own cut
  }
  // The hero and a foe inside the safe box as the camera is written now (the shot and the frame's correction).
  function framed(h, f) {
    const l = [h[0] + pose.ox + framing.x, h[1] + pose.oy + framing.y, (h[2] ?? 0) + pose.oz], z = pose.zoom + framing.z;
    const pn = panel();
    return inSafe(screenOf(pose.yaw, pose.pitch, z, l, h, optic.fov, aspect(), pn)) && inSafe(screenOf(pose.yaw, pose.pitch, z, l, f, optic.fov, aspect(), pn));
  }
  // An execution on the first shot at a new foe: predicted to die inside it (or a boss), the density's gap kept, room in the cut ration.
  function tryExec(foeId, tick) {
    if (!fast || exec || ins || !hop || tick - hop.land < COMBO_MODE.landQuietMs || tick - insEnd < COMBO_MODE.landQuietMs || attackers.size >= SWARM || hpLow()) return;
    const cls = classOf(foeId), big = boss(cls), gap = COMBO_MODE.gaps[density()] ?? COMBO_MODE.gaps.mid;
    if (!big && (tick - lastExec < gap || !predicted(cls))) return;
    startExec(foeId, tick);
  }
  // R21: a blade's execution, on any blow at the foe in hand: the one predicted to kill, a critical or a skill (see MELEE).
  function tryBlade(foeId, event, tick) {
    if (!fast || exec || ins || !hop || tick - insEnd < COMBO_MODE.landQuietMs || attackers.size >= SWARM || hpLow()) return;
    const cls = classOf(foeId), list = ttk.get(cls) ?? [], since = tick - (firstShot.get(foeId) ?? tick);
    if (!boss(cls) && tick - lastExec < MELEE.execGapMs) return;
    const finish = event.ty === CRIT || event.e === 'skl' || boss(cls) || (list.length >= COMBO_MODE.predictMin && middle(list) - since <= COMBO_MODE.predictMs);
    if (finish) startExec(foeId, tick);
  }
  function startExec(foeId, tick) {
    const h = hero()?.position, f = at(foeId);
    if (!h || !f) return;
    const kinds = KIT_EXECUTIONS[kitNow()], bag = bagOf('exec'), prev = bag.last, kind = reduced() ? 'split' : drawFrom(bag, Object.keys(kinds));
    if (cutsIn10(tick) + kinds[kind].cuts > LIMITS.cutsPer10s) { // no room in the ration: the long take goes on, the kind back in the bag
      if (!reduced()) { bag.bag.push(kind); bag.last = prev; }
      return;
    }
    lastExec = tick;
    exec = { kind, at: tick, foe: foeId, foeAt: [...f], yf: yawFacing(f[0] - h[0], f[1] - h[1]), dist: dist(h, f), m: random() < 0.5 ? 1 : -1,
      shape: random() < 0.5 ? 'wedge' : 'para', rackAt: random() < 0.5 ? tick : null, killed: null, step: 0, view: null, saved: null, shown: 0 };
    counts.execs[kind] = (counts.execs[kind] ?? 0) + 1;
  }
  // The end of an execution: aborted (the world cut away: a teleport) leaves the camera to that cut; otherwise the hop's composition is cut back.
  function endExec(tick, aborted) {
    const e = exec;
    exec = null; unhide(); optic.fov = GOD_FOV; optic.dof = { mode: 0, a: null, b: null, rack: 0, strength: 0 };
    if (!e) return;
    if (aborted) { fx('abort', {}); return; }
    if (e.kind === 'split') return; // (it has cut back to the composition itself: a blade's next one comes with the next kill or foe)
    fx('barsOut', {});
    const h = hero()?.position, f = at(hop?.foe);
    const lean = hop && h && f && dist(h, f) <= FOE_FAR ? hop.comp.lean : 0;
    if (hop && blade()) { bladeComp(tick); return; } // R21: the kill is a blade's change of composition
    if (hop && cutsIn10(tick) < LIMITS.cutsPer10s) cutTo(hop.comp.id, hop.yf + hop.comp.off, hop.comp.p, pose.zoom > 0 ? clamp(hop.comp.z * (1 - COMBO_MODE.pushMax / 2), 65, 325) : hop.comp.z, h && f ? (f[0] - h[0]) * lean : 0, h && f ? (f[1] - h[1]) * lean : 0, tick, false);
  }
  // One frame of an execution: the view it wants now (a new view id is a cut) and the optics.
  function execView(tick, h) {
    const e = exec, a = tick - e.at, k = e.killed === null ? -1 : tick - e.killed;
    if (at(e.foe)) e.foeAt = [...at(e.foe)];
    if ((e.killed !== null && k > COMBO_MODE.execTailMs && tick - shotAt >= COMBO_MODE.execBeatMs) || (e.killed === null && a > COMBO_MODE.execMaxMs)) { endExec(tick, false); return null; }
    const f = e.foeAt, m = e.m, beatOk = a >= COMBO_MODE.execBeatMs;
    if (e.kind === 'shoulder') { // 貼肩拉焦: close behind the shoulder, the gun's way; the focus racks from the gunner to the prey
      const z0 = clamp(52 + e.dist * 4.5, 70, 92), from = e.rackAt;
      optic.dof = { mode: 2, a: 'hero', b: e.foe, rack: from === null ? 0 : smooth((tick - from - 120) / 320), strength: 1 };
      return { id: 'exec-shoulder', yaw: e.yf + 24 * m, p: 207, z: z0 - 4 * unit(a / 1200), look: lerp2(h, f, 0.46) };
    }
    if (e.kind === 'slash') { // 對決斜線: the two at the ends of one slanted line; the bars slam shut on the kill and open on the gunner, low
      const after = e.killed !== null && k >= 90 && beatOk;
      if (e.killed !== null && !e.shut) { e.shut = true; fx('shut', { value: 1 }); }
      if (after && !e.opened) { e.opened = true; fx('shut', { value: 0 }); }
      optic.dof = after ? { mode: 2, a: 'hero', b: 'hero', rack: 0, strength: 1 } : { mode: 1, a: 'hero', b: e.foe, rack: 0, strength: 1 };
      return after ? { id: 'exec-slash-hero', yaw: e.yf + 150 * m, p: 201, z: 84 - 6 * unit((k - 90) / 470), look: h }
        : { id: 'exec-slash', yaw: e.yf + 48 * m, p: 209, z: clamp(72 + e.dist * 8, 96, 144), look: lerp2(h, f, 0.5) };
    }
    if (e.kind === 'muzzle') { // 槍口正面 -> 俯衝: from the prey's side into the muzzle; on the kill, straight down over the fallen
      const drop = e.killed !== null && beatOk;
      if (drop && e.dropAt === undefined) e.dropAt = tick;
      optic.dof = drop ? { mode: 0, a: null, b: null, rack: 0, strength: 0 } : { mode: 2, a: 'hero', b: 'hero', rack: 0, strength: 1 };
      return drop ? { id: 'exec-drop', yaw: e.yf, p: 256, z: 132 - 28 * unit((tick - e.dropAt) / 560), look: f } : { id: 'exec-muzzle', yaw: e.yf + 180, p: 203, z: 74 - 8 * unit(a / 700), look: h };
    }
    return kitView(e, tick, h, f, a, k, beatOk);
  }
  // 包 2: the other kits' kinds. Two beats each but 順箭 and 拉焦點名: the second view comes with the kill, once the first has had its 0.5 s (a kind in
  // SHUTS: its bars shut on the kill and open 90 ms later on the second view). 正面拉弓 cuts behind the bow at 0.5 s, kill or not: the arrow's hit
  // is what that view is for.
  function kitView(e, tick, h, f, a, k, beatOk) {
    const m = e.m, mid = lerp2(h, f, 0.5), shuts = SHUTS.has(e.kind), two = e.killed !== null && beatOk && (!shuts || k >= 90);
    if (shuts && e.killed !== null && !e.shut) { e.shut = true; fx('shut', { value: 1 }); }
    if (shuts && two && !e.opened) { e.opened = true; fx('shut', { value: 0 }); }
    if (two && e.twoAt === undefined) e.twoAt = tick;
    const since = two ? tick - e.twoAt : 0, focus = (a0, b0 = a0, rack = 0, mode = 2) => { optic.dof = { mode, a: a0, b: b0, rack, strength: 1 }; }, deep = () => { optic.dof = { mode: 0, a: null, b: null, rack: 0, strength: 0 }; };
    switch (e.kind) {
      case 'draw': // 正面拉弓 -> 命中: the archer seen from the front as it draws; then close behind it, down the arrow's way, the prey sharp
        if (beatOk) { focus(e.foe); return { id: 'exec-draw-pov', yaw: e.yf + 6 * m, p: 197, z: clamp(58 + e.dist * 3, 66, 90), look: lerp2(h, f, 0.8) }; }
        focus('hero'); return { id: 'exec-draw', yaw: e.yf + 180 + 20 * m, p: 199, z: 72 - 6 * unit(a / 900), look: h };
      case 'arrow': // 順箭: low behind the archer, a long lens down the line, a sharp band through both; the kill's lines run along it
        focus('hero', e.foe, 0, 1); return { id: 'exec-arrow', yaw: e.yf + 8 * m, p: 203, z: clamp(70 + e.dist * 7, 90, 150) - 8 * unit(a / 1200), look: lerp2(h, f, 0.6) };
      case 'hawk': // 鷹眼: high and far, a miniature (tilt band); the bars shut on the kill and open low by the fallen
        if (two) { deep(); return { id: 'exec-hawk-low', yaw: e.yf + 180 - 30 * m, p: 200, z: 80 - 6 * unit(since / 600), look: f }; }
        focus('hero', e.foe, 0, 1); return { id: 'exec-hawk', yaw: e.yf + 40 * m, p: 250, z: clamp(120 + e.dist * 5, 140, 190), look: mid };
      case 'cleave': // 斜劈: low and side on, the line across; the kill a negative frame and lines along the blow; then the blade low, from below
        if (two) { focus('hero'); return { id: 'exec-cleave-hero', yaw: e.yf + 140 * m, p: 196, z: 80 - 6 * unit(since / 600), look: h }; }
        focus('hero', e.foe, 0, 1); return { id: 'exec-cleave', yaw: e.yf + 90 * m, p: 204, z: clamp(64 + e.dist * 6, 72, 96), look: mid };
      case 'silhouette': // 剪影: from behind the prey, the hero coming on, sharp; the kill a negative frame; then pulled out over both
        if (two) { deep(); return { id: 'exec-sil-wide', yaw: e.yf + 180 + 15 * m, p: 224, z: 104 + 30 * unit(since / 600), look: mid }; }
        focus('hero'); return { id: 'exec-sil', yaw: e.yf + 180 + 15 * m, p: 205, z: clamp(70 + e.dist * 5, 74, 96), look: lerp2(h, f, 0.4) };
      case 'crush': // 壓頂: high behind the hero, down on the prey; the bars shut on the kill and open straight over the fallen
        if (two) { deep(); return { id: 'exec-crush-top', yaw: e.yf, p: 266, z: 96, look: f }; }
        focus('hero', e.foe, 0, 1); return { id: 'exec-crush', yaw: e.yf + 12 * m, p: 244, z: clamp(80 + e.dist * 6, 88, 110), look: lerp2(h, f, 0.6) };
      case 'skyfall': // 天降: a slow push in to the caster's feet (its circle), sharp; the bars close to a slit on the kill and open high over the ground hit
        if (two) { deep(); return { id: 'exec-sky', yaw: e.yf, p: 262, z: 150 + 10 * unit(since / 600), look: f }; }
        focus('hero'); return { id: 'exec-circle', yaw: e.yf + 30 * m, p: 214, z: 84 - 12 * unit(a / 1200), look: h };
      case 'backlight': // 逆光: from the front and as low as Legacy goes, the caster against the sky; the kill a negative frame; then pulled out wide
        if (two) { deep(); return { id: 'exec-back-wide', yaw: e.yf + 180 + 25 * m, p: 226, z: 112 + 40 * unit(since / 700), look: mid }; }
        focus('hero'); return { id: 'exec-back', yaw: e.yf + 180, p: 192, z: 74, look: h };
      case 'rack': // 拉焦點名: behind the caster's shoulder, the focus on it, racked to the prey in 0.5 s
        focus('hero', e.foe, smooth((tick - e.at - 200) / 500)); return { id: 'exec-rack', yaw: e.yf + 22 * m, p: 208, z: clamp(56 + e.dist * 4.5, 72, 96) - 4 * unit(a / 1200), look: lerp2(h, f, 0.46) };
      default: return null;
    }
  }
  // 對決半畫面: one frame held, the foe's face and the hero's shot in the next two (each its own camera, fov 30), the view back, then the split
  // holds until the kill (it bursts) or COMBO_MODE.predictMs (it slides away). The camera moves only under the held frame.
  function splitStep(tick, h) {
    const e = exec, f = at(e.foe) ?? e.foeAt;
    if (e.step === 0) { e.saved = { yaw: pose.yaw, pitch: pose.pitch, zoom: pose.zoom, ox: pose.ox, oy: pose.oy, id: shot.id }; fx('hold', { frames: 3 }); e.step = 1; return; }
    if (e.step === 1 || e.step === 2) {
      const foeFace = e.step === 1, subject = foeFace ? f : h, yaw = foeFace ? e.yf : e.yf + 180;
      unhide();
      if (!foeFace && at(e.foe)) { hidden = e.foe; hide(e.foe, true); } // the foe stands between the camera and the hero's face
      optic.fov = FACE_FOV;
      cutTo(`snap-${e.step}`, yaw, 195, 65, subject[0] - h[0], subject[1] - h[1], tick, true);
      fx('snap', { slot: foeFace ? 0 : 1, last: !foeFace, id: foeFace ? e.foe : selfId(), slant: 0.08 * e.m });
      e.step++;
      return;
    }
    if (e.step === 3) { unhide(); optic.fov = GOD_FOV; cutTo(e.saved.id, e.saved.yaw, e.saved.pitch, e.saved.zoom, e.saved.ox, e.saved.oy, tick, true); e.step = 4; e.shown = tick; return; }
    if (e.killed !== null) { fx('splitEnd', { burst: true }); endExec(tick, false); }
    else if (tick - e.shown > COMBO_MODE.predictMs) { fx('splitEnd', { burst: false }); endExec(tick, false); }
  }
  // ---- R22 inserts (INSERTS) ----
  const yawAt = (from, to) => (from && to && dist(from, to) > 0.01 ? yawFacing(to[0] - from[0], to[1] - from[1]) : pose.yaw);
  // Try a kit's kinds on foe; true: one is on the screen now. Never in danger (3 attackers, low HP), indoors (Legacy's tight bounds), with
  // reduced motion, inside an execution, inside its gaps or inside the shot's hold. Its cuts are outside the ration (12/08 user: the foe's
  // shoulder every 10-15 s; the ration's 3 in 10 s is the director's own cuts besides): the gaps bound them, at most 6 + 3 + 3 a minute.
  const due = (kind, tick) => (tick - (insLast[kind] ?? -Infinity)) / INSERTS[kind].gapMs;
  function tryIns(kinds, foeId, tick) {
    const h = hero()?.position, f = at(foeId);
    if (!on || ins || exec || dead || !h || !f || reduced() || indoor() || attackers.size >= SWARM || hpLow() || tick - insEnd < INSERT.gapMs) return false;
    if (fast && hop && !blade() ? tick - hop.land < COMBO_MODE.landQuietMs : held(tick)) return false; // a hop: its landing is the world's cut
    const list = ttk.get(classOf(foeId)) ?? [];
    if (list.length < COMBO_MODE.predictMin || middle(list) < INSERT.minTtkMs) return false; // the fight must be known to outlast the cut in
    const main = kind => kind === 'ots' && due(kind, tick) >= 1; // R22 第 5 點: the shoulder, the main one, first once due
    for (const kind of [...kinds].sort((a, b) => main(b) - main(a) || due(b, tick) - due(a, tick))) { // else the most overdue (in its own gaps) first; a stable sort: ties in order
      const row = INSERTS[kind];
      if (tick - (insLast[kind] ?? -1e9) < row.gapMs) continue;
      const who = kind === 'bystander' ? mobNear(h[0], h[1], INSERT.far, INSERT.near, new Set([foeId, ...attackers.keys()])) : kind === 'fpv' ? selfId() : foeId;
      if (who === null || who === undefined || (kind !== 'fpv' && !at(who))) continue;
      startIns(kind, who, foeId, tick);
      insFoe = foeId;
      return true;
    }
    return false;
  }
  // The cut in: the eye (its height from the sprite), its bearing on the subject (fixed while it lasts), the lens, the eye's sprite hidden.
  function startIns(kind, who, foeId, tick) {
    const row = INSERTS[kind], h = hero().position, eyeP = kind === 'fpv' ? h : at(who), subject = kind === 'fpv' ? at(foeId) : h;
    ins = { kind, row, at: tick, who, foe: foeId, spot: [...eyeP], lift: eye(who), yaw: yawAt(eyeP, subject), endAt: null, rackAt: null };
    insLast[kind] = tick; counts.inserts[kind] = (counts.inserts[kind] ?? 0) + 1;
    if (row.hide) { unhide(); hidden = who; hide(who, true); }
    optic.fov = row.fov; optic.damage = 0.45;
    cutTo(row.id, ins.yaw, row.p, row.z, 0, 0, tick, true);
    placeIns(h);
  }
  // The look point at the eye (a bystander's stays where it stood: the frame is still), side cells to the screen's right, up to the eye's height.
  function placeIns(h) {
    const i = ins, e = i.kind === 'bystander' ? i.spot : i.kind === 'fpv' ? h : at(i.who) ?? i.spot, r = (i.yaw * Math.PI) / 180;
    if (i.kind !== 'bystander') i.spot = [...e];
    pose.ox = e[0] - h[0] + i.row.side * Math.cos(r); pose.oy = e[1] - h[1] + i.row.side * Math.sin(r); pose.oz = (e[2] ?? 0) - (h[2] ?? 0) + i.lift;
    optic.dof = i.kind === 'bystander' ? { mode: 2, a: i.who, b: 'hero', rack: i.rackAt === null ? 0 : smooth((lastTick - i.rackAt) / INSERT.rackMs), strength: 1 }
      : { mode: 2, a: i.kind === 'fpv' ? i.foe : 'hero', b: null, rack: 0, strength: 1 };
  }
  // The end: aborted (a teleport, the finger, off) leaves the camera to what comes; otherwise a hard cut back: a blade's next composition, a hop's
  // own, or the scene's 開戰 shot (the patrol when the fight is over).
  function endIns(tick, aborted) {
    const i = ins;
    ins = null; insEnd = tick; unhide(); optic.fov = GOD_FOV; optic.dof = { mode: 0, a: null, b: null, rack: 0, strength: 0 }; optic.damage = 1; pose.oz = 0;
    if (aborted || !i) return;
    const h = hero()?.position, f = fast && hop ? at(hop.foe) : at(foe);
    if (fast && hop) {
      if (h && f) hop.yf = yawAt(h, f); // a cut may lay the line hero -> foe up the screen at once
      const keepFoe = hop.foe;
      if (blade()) { bladeComp(tick, true); hop.foe = keepFoe; } else cutTo(hop.comp.id, hop.yf + hop.comp.off, hop.comp.p, hop.comp.z, 0, 0, tick, true);
      return;
    }
    if (!(at(foe) && start('engage', tick, true))) start('patrol', tick, true);
  }
  // A sight event while an insert is on: what ends it, and the bystander's rack.
  function insEvent(event, heroAt, killed, tick) {
    const i = ins;
    if (i.kind === 'bystander') {
      if (heroAt !== null && heroAt !== i.foe) { if (fast && hop) hop.foe = heroAt; endIns(tick, false); return; } // the first blow at it (or at a third one: it got away)
      if (killed && event.id === i.foe && i.rackAt === null) i.rackAt = tick; // the other one down: the focus goes to the hero coming
      if (event.e === 'out' && event.id === i.who) endIns(tick, false);
      return;
    }
    const endAt = Math.max(tick + INSERT.tailMs, i.at + (i.row.minMs ?? 0)); // (the shoulder is held its 2 s whatever: the user's 2-4 s)
    if (killed && event.id === i.foe) i.endAt = endAt;
    else if (event.e === 'out' && event.id === i.who && i.kind !== 'fpv' && i.endAt === null) i.endAt = endAt;
  }
  // One frame of an insert: false once it has ended (the caller then goes on with the shot cut back to).
  function insFrame(tick, h) {
    const i = ins, p = h.position;
    if (tick - i.at >= i.row.maxMs || (i.endAt !== null && tick >= i.endAt) || (i.kind === 'bystander' && dist(p, i.spot) > INSERT.stray)) { endIns(tick, false); return false; }
    placeIns(p);
    write(p);
    return true;
  }
  // R22 第 9 點 (12/08 user: 特效要想辦法跟著數字同時出現): an effect of a blow is drawn when Legacy draws its number - the event's tick + its
  // attackMT (Engine/MapEngine/Entity.js:741 Damage.add(..., Renderer.tick + pkt.attackMT)) - never the number held back. A kill's is drawn with
  // the killing blow's number: a class's HP is fixed, so the damage that killed it (hpOf: more than the total less the last blow, at most the total)
  // says which blow kills the next one; a blow that only may (or a foe others hit) leaves it to the death, as before.
  const dealt = new Map(), hpOf = new Map(), preKilled = new Set(), later = []; // foe -> { sum, last }; class -> { lo, hi }; foes whose kill is drawn; [at, kind, data]
  const fxAt = (at, kind, data, tick) => { if (at <= tick) fx(kind, data); else { later.push([at, kind, data]); if (later.length > 32) later.shift(); } };
  const flushFx = tick => { for (let i = 0; i < later.length;) if (later[i][0] <= tick) { const [, kind, data] = later.splice(i, 1)[0]; fx(kind, data); } else i++; };
  const learnHit = (event, other) => { const hit = Math.max(0, (event.dmg ?? 0) + (event.dmg2 ?? 0)), d = dealt.get(other); dealt.set(other, { sum: (d?.sum ?? 0) + hit, last: hit }); if (dealt.size > 64) dealt.delete(dealt.keys().next().value); return hit; };
  const learnShot = (other, tick) => { if (!firstShot.has(other)) { firstShot.set(other, tick); if (firstShot.size > 64) firstShot.delete(firstShot.keys().next().value); } };
  // The hero's first move at a foe (a blow, or a caster's cast: 詠唱 is where its fight starts): learnt in any mode; in this one the hop's bearing
  // and the execution. false: not in the mode.
  function engage(other, tick) {
    learnShot(other, tick);
    if (!fast) return false;
    if (hop && blade()) { // R21: a new foe is a new composition once this one has had its hold (after a kill it is the one the kill drew)
      if (hop.foe !== other) { // R22: or an insert on it (its end draws the composition)
        if (ins || tryIns(KIT_INSERTS.melee, other, tick)) hop.foe = other;
        else { if (hop.foe !== null && tick - hop.at >= LIMITS.minShotMs && !exec) bladeComp(tick); hop.foe = other; bladeAim(other); }
      }
    } else if (hop) { if (hop.foe !== other) aimHop(other, tick); if (hop.foe !== other) { hop.foe = other; if (!tryIns(KIT_INSERTS[kitNow()], other, tick)) tryExec(other, tick); } }
    return true;
  }
  // A blow of the hero at a foe in this mode (and its overlay in either mode).
  function heroShot(event, other, tick) {
    if (other !== combos.foe || tick - combos.at > 2000) combos.n = 0;
    combos.n++; combos.foe = other; combos.at = tick;
    const shown = tick + Math.max(0, event.amo ?? 0), hit = learnHit(event, other), hp = hpOf.get(classOf(other)); // shown: Legacy's number comes then
    fxAt(shown, 'shot', { id: other, div: event.div ?? 1, combo: combos.n, crit: event.ty === CRIT }, tick);
    if (hp && hit > 0 && dealt.get(other).sum >= hp.hi && !preKilled.has(other)) { // this blow kills: its kill's effect with its number
      preKilled.add(other); if (preKilled.size > 64) preKilled.delete(preKilled.values().next().value);
      fxAt(shown, 'kill', killLook(other, tick - chain.at <= COMBO_MODE.chainMs ? chain.n + 1 : 1), tick);
    }
    if (!engage(other, tick)) return;
    if (blade() && hop && !ins && insFoe !== other && hop.foe === other) tryIns(KIT_INSERTS.melee, other, tick); // R22: a blade's later blow (its first fell inside a hold)
    if (blade()) tryBlade(other, event, tick);
    if (!reduced()) kickAt = tick;
    if (exec?.foe === other && exec.rackAt === null && tick > exec.at) exec.rackAt = tick; // the rack on the second shot
    if (event.ty === CRIT) fxAt(shown, 'crit', { id: other, combo: combos.n }, tick);
  }
  // A foe the hero shot is dead: the rhythm, the prediction, the chain, the beat.
  function learnKill(id, tick) { // the rhythm and the prediction (kept while off too)
    const shotAt0 = firstShot.get(id), d = dealt.get(id), kind = classOf(id);
    dealt.delete(id);
    if (d && kind && d.last > 0) { // its HP: more than the total less the last blow, at most the total; a clash (others' blows, a heal) starts again
      const r = hpOf.get(kind), lo = Math.max(r?.lo ?? 0, d.sum - d.last), hi = Math.min(r?.hi ?? Infinity, d.sum);
      hpOf.set(kind, lo < hi ? { lo, hi } : { lo: d.sum - d.last, hi: d.sum }); if (hpOf.size > 32) hpOf.delete(hpOf.keys().next().value);
    }
    firstShot.delete(id);
    keep(rhythm.kills, tick, 8);
    const cls = classOf(id);
    if (shotAt0 !== undefined && cls) { const list = ttk.get(cls) ?? []; keep(list, tick - shotAt0, COMBO_MODE.predictKeep); ttk.set(cls, list); if (ttk.size > 32) ttk.delete(ttk.keys().next().value); }
  }
  // A kill's look: n the chain's count with it (an execution's foe: its kind's kill).
  function killLook(id, n) {
    const d = density(), big = exec?.foe === id;
    return { id, combo: combos.foe === id ? combos.n : 0, big, look: big ? EXEC_LOOK[exec.kind].kill : null, lines: !big && (d === 'high' || (d === 'mid' && (n === 1 || n % 3 === 0))) };
  }
  function heroKill(id, tick) {
    learnKill(id, tick);
    chain = { n: tick - chain.at <= COMBO_MODE.chainMs ? chain.n + 1 : 1, at: tick };
    const big = exec?.foe === id;
    if (big) { exec.killed = tick; if (EXEC_LOOK[exec.kind].punch && !reduced()) punch = { at: tick, amp: COMBO_MODE.execPunch, ms: COMBO_MODE.execPunchMs }; }
    else if (fast && !reduced()) punch = { at: tick, amp: COMBO_MODE.punch, ms: COMBO_MODE.punchMs };
    if (!preKilled.delete(id)) fx('kill', killLook(id, chain.n)); // drawn already with the killing blow's number (heroShot)
    if (combos.foe === id) combos.n = 0;
    if (!blade() || big) return; // R21: a blade's kill: its 連殺 entered, or the next composition
    if (fast && hop && !exec && !ins && tick - hop.at >= LIMITS.minShotMs) bladeComp(tick); // a composition just drawn (an execution's end) is held
    else if (!fast && rhythmFast(tick) && !held(tick)) { fast = true; pending = null; bladeComp(tick); } // (R22: a shot just cut back to is held: the next kill)
  }
  // One frame of the mode: the execution's view, or the hop's long take; then the same write as every shot.
  function fastFrame(tick, dt, h) {
    const p = h.position, limit = limits();
    if (exec?.kind === 'split') splitStep(tick, p);
    const view = exec && exec.kind !== 'split' ? execView(tick, p) : null;
    if (view) {
      if (view.id !== exec.view) { // an execution's beat: a rationed cut
        if (exec.view === null) fx('bars', { shape: EXEC_LOOK[exec.kind].bars ?? exec.shape, foe: exec.foe });
        exec.view = view.id;
        cutTo(view.id, view.yaw, view.p, clamp(view.z, 65, 325), view.look[0] - p[0], view.look[1] - p[1], tick, false);
      } else { pose.ox = view.look[0] - p[0]; pose.oy = view.look[1] - p[1]; }
      goal.zoom = view.z * (1 - COMBO_MODE.execPunch * pulse(tick - punch.at, punch.ms) * (punch.amp === COMBO_MODE.execPunch ? 1 : 0));
    } else if (hop && !exec) { // the long take: nothing turns; the look point to the target in hand; a slow push; the shot's kick, the kill's punch
      if (blade()) { // R21: no kill for quitMs is the styles again; a composition held holdMaxMs is the next one; a composition not cut in is moved to
        if (tick - Math.max(rhythm.kills.at(-1) ?? -1e9, fastSince) > MELEE.quitMs) { offFast(); start('patrol', tick); write(p); return; } // R22: drawn this frame (an insert cut short leaves its eye's height)
        if (tick - hop.at > MELEE.holdMaxMs) bladeComp(tick);
        if (!pose.cut) { damp(pose, 'yaw', pose.yaw + turnTo(pose.yaw, hop.yf + hop.comp.off), reduced() ? 0 : limit.yaw, dt); damp(pose, 'pitch', hop.comp.p, reduced() ? 0 : limit.pitch, dt); }
      }
      const f = at(hop.foe), near = f && dist(p, f) <= FOE_FAR, gx = near ? (f[0] - p[0]) * hop.comp.lean : 0, gy = near ? (f[1] - p[1]) * hop.comp.lean : 0;
      if (!pose.cut) {
        const k = 1 - Math.exp(-dt * 4.5), sx = (gx - pose.ox) * k, sy = (gy - pose.oy) * k, over = Math.hypot(sx, sy) / (COMBO_MODE.lookCps * dt);
        pose.ox += over > 1 ? sx / over : sx; pose.oy += over > 1 ? sy / over : sy; // the step, never longer than lookCps cells / s
      }
      const age = (tick - hop.at) / 1000, push = Math.max(1 - COMBO_MODE.pushMax, 1 - COMBO_MODE.pushPerS * age);
      goal.zoom = hop.comp.z * push * (1 + COMBO_MODE.kick * pulse(tick - kickAt, COMBO_MODE.kickMs) - punch.amp * pulse(tick - punch.at, punch.ms));
    }
    if (!pose.cut) { const cap = limit.zoom * 0.95 * dt; pose.zoom += clamp(clamp(goal.zoom, 65, 325) - pose.zoom, -cap, cap); } // never faster than the ceiling
    optic.damage = exec && exec.kind !== 'split' ? 0.45 : clamp(pose.zoom / 125, 0.5, 1); // Legacy's numbers are world-sized: a close view shrinks them
    write(p);
  }
  // R22 第 7 點: the foe the view must hold with the hero (null: none to hold, or an eye of its own).
  let holds = null; // (diagnostics: the foe held in the frame)
  function subject(p) {
    const id = ins ? (ins.kind === 'pov' || ins.kind === 'fpv' ? null : at(ins.foe) ? ins.foe : ins.kind === 'bystander' ? ins.who : null)
      : exec ? (exec.kind === 'split' && exec.step > 0 && exec.step < 4 ? null : exec.foe) : fast && hop ? hop.foe : foe;
    const f = id === null ? null : exec && id === exec.foe ? at(id) ?? exec.foeAt : at(id);
    holds = f && dist(p, f) <= SAFE.far ? id : null;
    return holds === null ? null : f;
  }
  // The frame's own correction (the look point and the zoom it adds to the shot's), and the shot's values it last saw.
  const framing = { x: 0, y: 0, z: 0, seen: null };
  let cutAt = -1e9; // the last cut drawn (a shot's, a world's or a frame's)
  function frameBoth(p) {
    const f = subject(p), fov = optic.fov, asp = aspect(), lz = (p[2] ?? 0) + pose.oz, cap = Math.min(325, indoor() ? INDOOR.zoomMax : 325);
    const pn = panel(), ok = (z, x, y, k) => inSafe(screenOf(pose.yaw, pose.pitch, z, [x, y, lz], p, fov, asp, pn), k) && inSafe(screenOf(pose.yaw, pose.pitch, z, [x, y, lz], f, fov, asp, pn), k);
    let want = { x: 0, y: 0, z: 0 };
    const lx = p[0] + pose.ox, ly = p[1] + pose.oy;
    if (ins && f && ok(pose.zoom + framing.z, lx + framing.x, ly + framing.y)) want = { x: framing.x, y: framing.y, z: framing.z }; // an insert's eye holds still (X4) while its frame holds both
    else if (f && !ok(pose.zoom, lx, ly)) { // the frame it moves to has SAFE.margin to spare: the shot's own push and lean do not take one of them out again
      let x = (p[0] + f[0]) / 2, y = (p[1] + f[1]) / 2, z = pose.zoom;
      if (ok(z, lx, ly, SAFE.margin)) { x = lx; y = ly; }
      for (let n = 0; n < 60 && z < cap && !ok(z, x, y, SAFE.margin); n++) z = Math.min(cap, z * SAFE.zoomStep);
      want = { x: x - lx, y: y - ly, z: z - pose.zoom };
    }
    const seen = framing.seen, dt = seen ? clamp((lastTick - seen.tick) / 1000, 0, 0.1) : 0, limit = limits(), cps = fast && hop && !exec && !ins ? COMBO_MODE.lookCps : limit.look;
    // A foe the glide would take more than SAFE.reframeS to bring in (a gunslinger's next foe 9 cells off, dead in a second) is cut to: a frame
    // cut (no ration: the world's, as a landing) half a second after the last cut (an execution's beat: a gunslinger kills a foe a second, a
    // shot's whole hold left the next one out, 74 % framed on the public site), never inside an execution or an insert.
    if (f && seen && !pose.cut && !ins && !exec && !reduced() && lastTick - cutAt >= SAFE.reframeGapMs
      && (Math.abs(want.z - framing.z) > limit.zoom * SAFE.reframeS || Math.hypot(want.x - framing.x, want.y - framing.y) > cps * SAFE.reframeS)) {
      pose.cut = true; cutAt = lastTick; counts.cuts++; counts.forced++; counts.reframes++; // the same shot drawn again: its hold runs on
    }
    if (pose.cut) Object.assign(framing, want);
    else if (seen) { // what is drawn (the shot's own and the frame's together) moves no faster than the ceiling: the two may cancel out
      const zr = limit.zoom * dt, lr = cps * dt;
      const z0 = seen.z + framing.z, z1 = pose.zoom + want.z; // the zoom drawn last frame, and the one wanted now
      framing.z = z0 + clamp(z1 - z0, -zr, zr) - pose.zoom;
      const x0 = seen.ox + framing.x, y0 = seen.oy + framing.y, gx = pose.ox + want.x - x0, gy = pose.oy + want.y - y0, len = Math.hypot(gx, gy), k = len > lr ? lr / len : 1;
      framing.x = x0 + gx * k - pose.ox; framing.y = y0 + gy * k - pose.oy;
    }
    framing.seen = { tick: lastTick, z: pose.zoom, ox: pose.ox, oy: pose.oy };
  }
  // The camera write every shot ends with (indoor bounds, the turn's wrap, Legacy's goals, a cut stepping over Legacy's easing).
  function write(p) {
    if (indoor()) {
      pose.pitch = clamp(pose.pitch, INDOOR.pitchMin, INDOOR.pitchMax);
      pose.zoom = Math.min(pose.zoom, INDOOR.zoomMax);
      pose.yaw = clamp(pose.yaw, INDOOR.yawMin, INDOOR.yawMax);
    }
    frameBoth(p);
    // Past half a turn both the view and its goal step back a whole turn, as Legacy's own drag does (Camera.js:386-392).
    const wrap = pose.yaw > 180 ? -360 : pose.yaw < -180 ? 360 : 0;
    if (wrap) { pose.yaw += wrap; goal.yaw += wrap; camera.angle[1] += wrap; }
    camera.angleFinal[0] = pose.pitch; camera.angleFinal[1] = pose.yaw; camera.zoomFinal = pose.zoom + framing.z;
    look.position[0] = p[0] + pose.ox + framing.x; look.position[1] = p[1] + pose.oy + framing.y; look.position[2] = p[2] + pose.oz;
    if (camera.target !== look) camera.setTarget(look);
    // Legacy's own easing (Camera.update: the position at 0.006 / ms, the angle and the zoom twice that, Camera.js:491-528) is stepped over every
    // frame, as Camera.init does: the director's moves are eased and held to the LIMITS already, and a second easing only leaves the picture
    // behind them (R22 第 7 點: a hero walking off, a foe half out of the safe box the director had framed). Legacy's update then moves nothing.
    camera.angle[0] = pose.pitch; camera.angle[1] = pose.yaw; camera.zoom = pose.zoom + framing.z;
    camera.position[0] = -look.position[0]; camera.position[1] = -look.position[1]; camera.position[2] = look.position[2];
    pose.cut = false;
  }

  const offFast = () => { if (ins) endIns(0, true); if (exec) endExec(0, true); hop = null; fast = false; optic.damage = 1; }; // the lens and the focus are only changed inside an execution
  return {
    // The switch. Off gives the hero back as the camera's target; the stage then puts Legacy's view back as a map entry does (Camera.init).
    set(value, tick = Date.now()) {
      if (Boolean(value) === on) return;
      on = Boolean(value);
      if (!on) { offFast(); later.length = 0; if (hero()) camera.setTarget(hero()); return; }
      Object.assign(pose, { yaw: camera.angleFinal[1], pitch: camera.angleFinal[0], zoom: camera.zoomFinal, ox: 0, oy: 0, oz: 0, cut: false });
      Object.assign(pose.v, { yaw: 0, pitch: 0, zoom: 0, ox: 0, oy: 0 });
      Object.assign(goal, { yaw: pose.yaw, pitch: pose.pitch, zoom: pose.zoom });
      Object.assign(framing, { x: 0, y: 0, z: 0, seen: null });
      lastTick = tick; holdUntil = 0; foe = null; attackers = new Map(); dead = resting = false; pending = null; lastHit = -1e9; travelUntil = 0;
      drawStyle(tick);
      if ((fast = rhythmFast(tick))) { startHop(tick); return; } // 包 1: the rhythm seen while off already says 連殺
      start('patrol', tick);
      shotAt = tick - LIMITS.minShotMs; // switching on is not a shot to be held: the first beat may take the screen at once
    },
    on: () => on,
    // R22 第 7 點: the foe the view holds (null: none, or an eye of its own), for the stage's faint mark under it (Legacy's GridSelector).
    target: () => (on ? holds : null),
    // A map entry (the stage's onLoad, after Camera.init). Another map is a new scene: the establishing shot, and a new style. The same map again is
    // a teleport (蒼蠅翅膀): a cut on the same bearing, and a new style once this one has had styleMinMs. Teleports in a burst are that one still
    // frame again and again (the same bearing, height and zoom): only the place changes under it.
    // 包 1: a teleport is the 連殺 mode's scene boundary: the mode is decided here, and in it the teleport cuts to the next hop's composition.
    map(tick = Date.now(), teleport = false) {
      if (teleport) keep(rhythm.wings, tick, 8);
      else { rhythm.kills.length = 0; ttk.clear(); firstShot.clear(); dealt.clear(); preKilled.clear(); later.length = 0; } // another map: its own rhythm and its own monsters (a class's HP is kept)
      if (!on) return;
      if (ins) endIns(tick, true); // R22: an insert gives way too
      if (exec) endExec(tick, true); // the teleport is first: it cuts, the execution's overlay goes in 120 ms
      foe = null; attackers = new Map(); dead = resting = false; lastHit = -1e9; travelUntil = 0;
      if (teleport && (fast = rhythmFast(tick))) { startHop(tick); return; }
      if (hop) { hop = null; optic.damage = 1; }
      fast = false;
      if (!teleport || tick - styleAt >= LIMITS.styleMinMs) drawStyle(tick);
      want(teleport ? 'teleport' : 'arrive', tick);
    },
    // R22: an insert under the finger is cut back first (the player is given the master's view, not another entity's eye).
    hold(tick = Date.now()) { holdUntil = tick + HOLD_MS; if (ins) { endIns(tick, false); if (hero()) write(hero().position); } },
    // One sight event, as the feed got it (only ids, types and cells are read).
    event(event, tick = Date.now()) {
      const self = selfId(), blow = (event.e === 'act' || event.e === 'skl') && !(event.e === 'act' && event.ty >= PICKUP && event.ty <= STAND);
      const heroAt = blow && event.s === self && event.t !== self && event.t ? event.t : null; // the hero's blow at a foe
      const killed = event.e === 'out' && event.why === DEAD && event.id !== self && firstShot.has(event.id);
      const cast = event.e === 'cast' && event.s === self && event.t && event.t !== self ? event.t : null; // 包 2: a caster's cast at a foe
      if (event.s === self && (event.e === 'cast' || event.e === 'gnd')) way = 'magic'; else if (heroAt !== null && event.e === 'act') way = null;
      if (heroAt !== null && !on) learnHit(event, heroAt);
      if (!on) { if (heroAt !== null) learnShot(heroAt, tick); if (cast !== null) learnShot(cast, tick); if (killed) learnKill(event.id, tick); return; }
      if (ins) insEvent(event, heroAt, killed, tick);
      if (heroAt !== null) heroShot(event, heroAt, tick);
      if (cast !== null) engage(cast, tick);
      if (killed) heroKill(event.id, tick);
      if (fast) { // 連殺模式: the hop's long take; only who hits the hero (被圍) and the hero's death are read besides
        if (event.e === 'out') attackers.delete(event.id);
        if (blow && event.t === self && event.s !== self) attackers.set(event.s, tick);
        if (blow && (event.s === self || event.t === self)) lastHit = tick;
        if (event.e === 'out' && event.id === self && event.why === DEAD) { offFast(); dead = true; want('death', tick); }
        if (blade() && event.e === 'mv' && event.id === self && hop) { // R22: a blade's walk up to a monster: the foe's shoulder, the hero coming on
          const h = hero()?.position, lock = h ? mobNear(h[0] + event.tx - event.fx, h[1] + event.ty - event.fy, LOCK_CELLS) : null;
          if (lock !== null && lock !== hop.foe && tryIns(['ots'], lock, tick)) hop.foe = lock;
        }
        return;
      }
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
          if (!swarmed && !(mine && (signature(tick) || tryIns(KIT_INSERTS[kitNow()], other, tick)))) want('engage', tick);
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
          if (mood !== 'swarm' && !signature(tick) && !(blade() && tryIns(['ots'], lock, tick))) want('engage', tick);
        }
      }
    },
    // Each Legacy frame, before Camera.update.
    frame(tick) {
      const dt = clamp((tick - lastTick) / 1000, 0, 0.1);
      lastTick = tick;
      if (later.length) flushFx(tick);
      const h = hero();
      if (!on || !h) return;
      if (tick < holdUntil) { // the player's view: remember it, write nothing
        if (shot.insert) { shot = rows('patrol')[0]; beat = 'patrol'; }
        pose.yaw = goal.yaw = camera.angleFinal[1]; pose.zoom = goal.zoom = camera.zoomFinal; pose.pitch = goal.pitch = camera.angleFinal[0];
        Object.assign(framing, { x: 0, y: 0, z: 0, seen: null }); // (the player's view is the shot now, its frame included)
        return;
      }
      for (const [id, seen] of attackers) if (tick - seen > SWARM_WINDOW_MS) attackers.delete(id);
      if (ins && insFrame(tick, h)) return; // R22: an insert holds the screen
      if (fast) { fastFrame(tick, dt, h); return; }
      const fighting = tick - lastHit <= COMBAT_QUIET_MS;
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
      write(p);
    },
    // 包 1: what the stage applies after frame(): Legacy's field of view, the depth of field (a / b: 'hero' or an entity id), the damage numbers' scale.
    optics: () => optic,
    diagnostics: () => ({ on, style, beat, shot: shot.id, mood, foe, pending: pending?.name ?? null, fast, hop: hop?.comp.id ?? null, exec: exec?.kind ?? null, insert: ins?.kind ?? null, eye: ins?.who ?? null, holds, stepOut: framing.z > 0.5, chain: chain.n, ...counts }),
  };
}
