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
  bowFront: [{ id: 'bow-front', p: 198, z: 70, lean: 0, yaw: 'behind', off: 180, via: 'cut', insert: true, max: 1100, then: 'engage' }], // oxlint-disable-line unicorn/no-thenable -- shot-plan data key (next beat), never awaited
  gunFront: [{ id: 'gun-front', p: 198, z: 70, lean: 0, yaw: 'behind', off: 180, via: 'cut', insert: true, max: 800, then: 'engage' }], // oxlint-disable-line unicorn/no-thenable -- shot-plan data key (next beat), never awaited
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
// 包 1 連殺模式 (DESIGN-CINEMA v3 §3.1-§3.5; 12/06 user: 我神槍手，繼續無感; 怪物打死太快). A gunslinger on prt_fild08 kills one every 1.09 s
// (first shot -> kill 0.66 s) and flies every 2.03 s (logs/r14/gs-stats.txt): no shot per monster fits. So, for a ranged kit at that rhythm, one
// composition per fly-wing hop (the teleport is the world's own cut), a long take inside it (no cut, no turn: the look point slides to the target in
// hand, a slow push), a beat on every shot and kill, and now and then an execution (處決) of the kill.
export const COMBO_MODE = Object.freeze({
  killGapMs: 1500, wings: 3, wingsWindowMs: 10000, // enter: the median of the last 3 kill gaps <= killGapMs, or >= wings teleports in the window
  lookCps: 9, pushPerS: 0.035, pushMax: 0.12, // the long take: the look point at most 9 cells / s; a push in of 3.5 % / s, 12 % at most
  kick: 0.012, kickMs: 110, punch: 0.025, punchMs: 180, execPunch: 0.06, execPunchMs: 300, // every shot / every kill / an execution's kill
  // R20 (12/08 中控): one composition is held for holdHops landings (about 4-5 s at the gunslinger's 1.5 s hop), then the next one (never the same
  // twice running); inside the run a landing keeps the composition, its bearing and its push: only the teleport's own cut, then the smooth follow.
  holdHops: 3,
  settleMs: 1000, // a hop's first target within this of landing sets the hop's bearing (a re-aim that is part of the landing's own cut)
  landQuietMs: 250, execMaxMs: 1900, execTailMs: 560, execBeatMs: 500, // an execution: not in a landing's first 250 ms; at most 1.9 s; its inner beats >= 0.5 s
  predictMs: 1200, predictMin: 3, predictKeep: 10, // predicted to die inside it: median first shot -> kill of the last (<= 10, >= 3) of its kind
  gaps: Object.freeze({ low: 12000, mid: 7000, high: 4000 }), hpLow: 0.3, chainMs: 1500,
});
// R21 (12/08 user: 近戰的沉浸也要優先). A blade does not fly: a swordsman kills one every 3.9 s (R18 實掛), so a hop is no scene boundary for it.
// Its own 連殺: the median of the last 3 kill gaps <= killGapMs. A new composition at every kill and at a new foe, none held past holdMaxMs; it is
// cut in only when the ration is empty (an execution's cuts stay free), else moved to inside LIMITS (a turn past panMax keeps the bearing: the
// walk to the next prey is a follow, a slow side move). An execution on the blow predicted to kill (the class's median first blow -> kill, less
// the time already spent, inside predictMs), or on a critical or a skill, at most one each execGapMs. No kill for quitMs: back to the styles.
export const MELEE = Object.freeze({ killGapMs: 5000, holdMaxMs: 7000, execGapMs: 8000, quitMs: 15000 });
// The hop's compositions (§3.3), around the line hero -> first target laid up the screen: off degrees, height, zoom, lean of the look point.
export const HOPS = Object.freeze([
  Object.freeze({ id: 'hop-shoulderL', off: 26, p: 210, z: 88, lean: 0.4 }), Object.freeze({ id: 'hop-shoulderR', off: -26, p: 210, z: 88, lean: 0.4 }),
  Object.freeze({ id: 'hop-oblique', off: 52, p: 212, z: 112, lean: 0.5 }), Object.freeze({ id: 'hop-high', off: 10, p: 224, z: 132, lean: 0.5 }),
]);
// 處決 of the ranged group (§3.4): three camera ones and the split (對決半畫面, shared by every group, the one left with reduced motion).
// cuts: the rationed cuts it spends going in (entry, inner beat); it is not started without that room in the ration. Its way out is a cut back
// to the hop's composition when the ration has room then; otherwise its last view stays (no turn) until the next landing cuts.
export const EXECUTIONS = Object.freeze({ shoulder: { cuts: 1 }, slash: { cuts: 2 }, muzzle: { cuts: 2 }, split: { cuts: 0 } });
// 包 2 (R16b / R17, §3.4 近戰組・法系組; 12/07 user: 法師和弓手現在都能掛機了，都可以做了): every kit its own hops and its own executions, the same
// engine, the same rules (rhythm, prediction, density, ration, abort). A blade's foe is a cell or two away: its hops are lower and lay the line
// more across the screen (the blows seen side on). A caster works from range and its spells cover ground: its hops are higher and wider.
export const KIT_HOPS = Object.freeze({
  gun: HOPS, bow: HOPS,
  melee: Object.freeze([
    Object.freeze({ id: 'hop-lowL', off: 68, p: 205, z: 82, lean: 0.5 }), Object.freeze({ id: 'hop-lowR', off: -68, p: 205, z: 82, lean: 0.5 }),
    Object.freeze({ id: 'hop-back', off: 18, p: 214, z: 94, lean: 0.5 }), Object.freeze({ id: 'hop-crane', off: 8, p: 228, z: 124, lean: 0.5 }),
  ]),
  magic: Object.freeze([
    Object.freeze({ id: 'hop-staffL', off: 30, p: 212, z: 100, lean: 0.4 }), Object.freeze({ id: 'hop-staffR', off: -30, p: 212, z: 100, lean: 0.4 }),
    Object.freeze({ id: 'hop-flank', off: 56, p: 214, z: 118, lean: 0.5 }), Object.freeze({ id: 'hop-arena', off: 14, p: 230, z: 144, lean: 0.5 }),
  ]),
});
// The bow's (正面拉弓 -> 命中, 順箭, 鷹眼), the blade's (斜劈, 剪影, 壓頂), the caster's (天降, 逆光, 拉焦點名); the split is every kit's fourth.
export const KIT_EXECUTIONS = Object.freeze({
  gun: EXECUTIONS,
  bow: Object.freeze({ draw: { cuts: 2 }, arrow: { cuts: 1 }, hawk: { cuts: 2 }, split: { cuts: 0 } }),
  melee: Object.freeze({ cleave: { cuts: 2 }, silhouette: { cuts: 2 }, crush: { cuts: 2 }, split: { cuts: 0 } }),
  magic: Object.freeze({ skyfall: { cuts: 2 }, backlight: { cuts: 2 }, rack: { cuts: 1 }, split: { cuts: 0 } }),
});
// Each kind's bars (null: wedge or parallelogram drawn at random) and its kill on the overlay: radial (集中線＋白閃), streak (speed lines along the
// blow), impact (衝擊格: a negative frame in place of the white flash); punch: the kill's zoom punch.
export const EXEC_LOOK = Object.freeze({
  shoulder: { bars: null, kill: 'radial', punch: true }, slash: { bars: 'para', kill: 'radial' }, muzzle: { bars: 'trap', kill: 'radial' },
  draw: { bars: 'wedge', kill: 'radial' }, arrow: { bars: null, kill: 'streak', punch: true }, hawk: { bars: 'para', kill: 'radial' },
  cleave: { bars: 'para', kill: 'streak impact', punch: true }, silhouette: { bars: 'trap', kill: 'impact' }, crush: { bars: 'para', kill: 'radial' },
  skyfall: { bars: 'iris', kill: 'radial' }, backlight: { bars: 'trap', kill: 'impact' }, rack: { bars: null, kill: 'radial', punch: true },
  split: { bars: null, kill: null },
});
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
// Legacy's turn that puts the map vector (dx, dy) straight up the screen (away from the camera). Camera.update's modelView is rotateX(height) x
// rotateY(turn) (Camera.js:539-540) over the world (x, -altitude, y): the ground vector that ends up along the view's depth is (-sin turn, cos turn),
// the one along the screen's right (cos turn, sin turn).
export const yawFacing = (dx, dy) => (Math.atan2(-dx, dy) * 180) / Math.PI;
// The eye's projection (odin-rbl-stage.mjs fit / lens): Legacy's own line, Renderer.resize (Renderer/Renderer.js:307 in roBrowserLegacy:
// mat4.perspective(vFov, width / height, 1, 1000, Camera.projection)), for the eye's panel { width, height, cx, cy, scaleH }: the view's centre put
// at (cx, cy) of the panel (clip x' = x + dx * w, w = -z), and a panel taller than scaleH shows more at the same scale. A centred panel with
// scaleH = height is Legacy's matrix exactly. perspective: gl-matrix's mat4.perspective (passed in: this module has no vendor import).
export function eyeProjection(perspective, out, vFov, { width, height, cx, cy, scaleH }) {
  const projection = perspective(vFov, width / height, 1, 1000, out);
  projection[8] -= 2 * cx / width - 1;
  projection[9] -= 1 - 2 * cy / height;
  projection[0] *= scaleH / height; projection[5] *= scaleH / height;
  return projection;
}
// A critically damped approach (the game "smooth damp"): eases in and out, and never faster than max.
function damp(state, key, goal, max, dt) {
  const omega = 2 / LIMITS.smoothS, x = omega * dt, decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const from = state[key], change = clamp(from - goal, -max * LIMITS.smoothS, max * LIMITS.smoothS);
  const temp = (state.v[key] + omega * change) * dt;
  state.v[key] = (state.v[key] - omega * temp) * decay;
  state[key] = from + clamp((change + temp) * decay - change, -max * dt, max * dt);
}

// camera: Legacy's Camera. entity(id): a drawn entity ({ position }) or null. hero(): the hero's entity. selfId(): the hero's id in the events.
// aspect(): the panel's width / height. reduced(): 簡化版（現在沒有人傳，一律完整演；使用者 12/25）. indoor(): Legacy's DB.isIndoor of the map. kit(): melee | bow | gun |
// magic (the hero's weapon). mobNear(x, y, cells): the nearest monster's id within cells of the client cell (x, y), or null. random(): the style draw.
// 包 1: classOf(id): a monster's class (the prediction is per class). fx(kind, data): the overlay (odin-film.mjs through the stage): shot / kill /
// crit / bars / barsOut / shut / hold / snap / splitEnd / abort. density(): low | mid | high (how often an execution may come). hpLow():
// the hero is under COMBO_MODE.hpLow of its HP. boss(cls): a boss / MVP class (its kill always gets an execution). hide(id, on): hide an entity
// for one still (Legacy's own hideEntity, Renderer/Entity/EntityRender.js:336, as its first person hides the hero, Camera.js:444).
export function createImmersive({ camera, entity, hero, selfId, aspect = () => 0.46, reduced = () => false, indoor = () => false, kit = () => 'melee', mobNear = () => null, random = Math.random,
  classOf = () => 0, fx = () => {}, density = () => 'mid', hpLow = () => false, boss = () => false, hide = () => {} }) {
  let on = false, holdUntil = 0, lastTick = 0;
  let style = null, styleAt = 0, bag = [];
  let beat = 'patrol', shot = COMMON.patrol[0], shotAt = 0, pending = null, mood = 'patrol';
  const pose = { yaw: 0, pitch: 230, zoom: 125, ox: 0, oy: 0, cut: false, v: { yaw: 0, pitch: 0, zoom: 0, ox: 0, oy: 0 } }; // what the director last wrote
  const goal = { yaw: 0, pitch: 230, zoom: 125 }; // ox / oy are worked out each frame from the entities
  let foe = null, lastHit = -1e9, attackers = new Map(), dead = false, resting = false, travelUntil = 0, lastSignature = -1e9;
  const picks = {}, cuts = [];
  const look = { position: [0, 0, 0] }; // the point Legacy's camera follows instead of the hero (Camera.target)
  const counts = { shots: {}, cuts: 0, forced: 0, merged: 0, dropped: 0, demoted: 0, styles: [], execs: {} };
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

  // ---- 包 1 連殺模式 ----
  const rhythm = { kills: [], wings: [] }; // ticks, kept while off too: the mode is known the moment it is switched on
  const firstShot = new Map(), ttk = new Map(), combos = { foe: null, n: 0, at: -1e9 }; // foe -> first shot; class -> recent first shot -> kill ms
  let fast = false, fastSince = 0, hop = null, exec = null, lastExec = -1e9, chain = { n: 0, at: -1e9 }, kickAt = -1e9, punch = { at: -1e9, amp: 0, ms: 1 }, hidden = null;
  const bags = {}, kitNow = () => (Object.hasOwn(KIT_EXECUTIONS, kit()) ? kit() : 'melee');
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
    counts.cuts++;
    pose.yaw = goal.yaw = pose.yaw + turnTo(pose.yaw, yaw); pose.pitch = goal.pitch = pitch; pose.zoom = goal.zoom = zoom; pose.ox = ox; pose.oy = oy; pose.cut = true;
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
  function bladeComp(tick) { // (entered by a kill: the quit counts from that kill; by the switch or a landing: startHop timed it)
    const hops = KIT_HOPS[kitNow()], id = drawFrom(bagOf('hop'), hops.map(row => row.id)), comp = hops.find(row => row.id === id);
    const yf = hop ? hop.yf : pose.yaw - comp.off;
    hop = { at: tick, land: tick, n: COMBO_MODE.holdHops, comp, yf, set: true, foe: null };
    optic.dof = { mode: 0, a: null, b: null, rack: 0, strength: 0 };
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
    if (!hop || hop.set) return;
    hop.set = true;
    const h = hero()?.position, f = at(foeId);
    if (!h || !f || tick - hop.land > COMBO_MODE.settleMs || dist(h, f) < 0.01) return; // late: the bearing stays (nothing turns inside a hop)
    const yf = yawFacing(f[0] - h[0], f[1] - h[1]);
    if (Math.abs(turnTo(pose.yaw, yf + hop.comp.off)) < LIMITS.cutYaw) return;
    hop.yf = yf;
    cutTo(hop.comp.id, yf + hop.comp.off, hop.comp.p, pose.zoom, pose.ox, pose.oy, tick, true); // part of the landing's own cut
  }
  // An execution on the first shot at a new foe: predicted to die inside it (or a boss), the density's gap kept, room in the cut ration.
  function tryExec(foeId, tick) {
    if (!fast || exec || !hop || tick - hop.land < COMBO_MODE.landQuietMs || attackers.size >= SWARM || hpLow()) return;
    const cls = classOf(foeId), big = boss(cls), gap = COMBO_MODE.gaps[density()] ?? COMBO_MODE.gaps.mid;
    if (!big && (tick - lastExec < gap || !predicted(cls))) return;
    startExec(foeId, tick);
  }
  // R21: a blade's execution, on any blow at the foe in hand: the one predicted to kill, a critical or a skill (see MELEE).
  function tryBlade(foeId, event, tick) {
    if (!fast || exec || !hop || attackers.size >= SWARM || hpLow()) return;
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
  const learnShot = (other, tick) => { if (!firstShot.has(other)) { firstShot.set(other, tick); if (firstShot.size > 64) firstShot.delete(firstShot.keys().next().value); } };
  // The hero's first move at a foe (a blow, or a caster's cast: 詠唱 is where its fight starts): learnt in any mode; in this one the hop's bearing
  // and the execution. false: not in the mode.
  function engage(other, tick) {
    learnShot(other, tick);
    if (!fast) return false;
    if (hop && blade()) { // R21: a new foe is a new composition once this one has had its hold (after a kill it is the one the kill drew)
      if (hop.foe !== other) { if (hop.foe !== null && tick - hop.at >= LIMITS.minShotMs && !exec) bladeComp(tick); hop.foe = other; bladeAim(other); }
    } else if (hop) { if (!hop.set) aimHop(other, tick); if (hop.foe !== other) { hop.foe = other; tryExec(other, tick); } }
    return true;
  }
  // A blow of the hero at a foe in this mode (and its overlay in either mode).
  function heroShot(event, other, tick) {
    if (other !== combos.foe || tick - combos.at > 2000) combos.n = 0;
    combos.n++; combos.foe = other; combos.at = tick;
    fx('shot', { id: other, div: event.div ?? 1, combo: combos.n, crit: event.ty === CRIT });
    if (!engage(other, tick)) return;
    if (blade()) tryBlade(other, event, tick);
    if (!reduced()) kickAt = tick;
    if (exec?.foe === other && exec.rackAt === null && tick > exec.at) exec.rackAt = tick; // the rack on the second shot
    if (event.ty === CRIT) fx('crit', { id: other, combo: combos.n });
  }
  // A foe the hero shot is dead: the rhythm, the prediction, the chain, the beat.
  function learnKill(id, tick) { // the rhythm and the prediction (kept while off too)
    const shotAt0 = firstShot.get(id);
    firstShot.delete(id);
    keep(rhythm.kills, tick, 8);
    const cls = classOf(id);
    if (shotAt0 !== undefined && cls) { const list = ttk.get(cls) ?? []; keep(list, tick - shotAt0, COMBO_MODE.predictKeep); ttk.set(cls, list); if (ttk.size > 32) ttk.delete(ttk.keys().next().value); }
  }
  function heroKill(id, tick) {
    learnKill(id, tick);
    chain = { n: tick - chain.at <= COMBO_MODE.chainMs ? chain.n + 1 : 1, at: tick };
    const n = chain.n, d = density(), big = exec?.foe === id;
    if (big) { exec.killed = tick; if (EXEC_LOOK[exec.kind].punch && !reduced()) punch = { at: tick, amp: COMBO_MODE.execPunch, ms: COMBO_MODE.execPunchMs }; }
    else if (fast && !reduced()) punch = { at: tick, amp: COMBO_MODE.punch, ms: COMBO_MODE.punchMs };
    fx('kill', { id, combo: combos.foe === id ? combos.n : 0, big, look: big ? EXEC_LOOK[exec.kind].kill : null, lines: !big && (d === 'high' || (d === 'mid' && (n === 1 || n % 3 === 0))) });
    if (combos.foe === id) combos.n = 0;
    if (!blade() || big) return; // R21: a blade's kill: its 連殺 entered, or the next composition
    if (fast && hop && !exec && tick - hop.at >= LIMITS.minShotMs) bladeComp(tick); // a composition just drawn (an execution's end) is held
    else if (!fast && rhythmFast(tick)) { fast = true; pending = null; bladeComp(tick); }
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
        if (tick - Math.max(rhythm.kills.at(-1) ?? -1e9, fastSince) > MELEE.quitMs) { offFast(); start('patrol', tick); return; }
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
  // The camera write every shot ends with (indoor bounds, the turn's wrap, Legacy's goals, a cut stepping over Legacy's easing).
  function write(p) {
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
  }

  const offFast = () => { if (exec) endExec(0, true); hop = null; fast = false; optic.damage = 1; }; // the lens and the focus are only changed inside an execution
  return {
    // The switch. Off gives the hero back as the camera's target; the stage then puts Legacy's view back as a map entry does (Camera.init).
    set(value, tick = Date.now()) {
      if (Boolean(value) === on) return;
      on = Boolean(value);
      if (!on) { offFast(); if (hero()) camera.setTarget(hero()); return; }
      Object.assign(pose, { yaw: camera.angleFinal[1], pitch: camera.angleFinal[0], zoom: camera.zoomFinal, ox: 0, oy: 0, cut: false });
      Object.assign(pose.v, { yaw: 0, pitch: 0, zoom: 0, ox: 0, oy: 0 });
      Object.assign(goal, { yaw: pose.yaw, pitch: pose.pitch, zoom: pose.zoom });
      lastTick = tick; holdUntil = 0; foe = null; attackers = new Map(); dead = resting = false; pending = null; lastHit = -1e9; travelUntil = 0;
      drawStyle(tick);
      if ((fast = rhythmFast(tick))) { startHop(tick); return; } // 包 1: the rhythm seen while off already says 連殺
      start('patrol', tick);
      shotAt = tick - LIMITS.minShotMs; // switching on is not a shot to be held: the first beat may take the screen at once
    },
    on: () => on,
    // A map entry (the stage's onLoad, after Camera.init). Another map is a new scene: the establishing shot, and a new style. The same map again is
    // a teleport (蒼蠅翅膀): a cut on the same bearing, and a new style once this one has had styleMinMs. Teleports in a burst are that one still
    // frame again and again (the same bearing, height and zoom): only the place changes under it.
    // 包 1: a teleport is the 連殺 mode's scene boundary: the mode is decided here, and in it the teleport cuts to the next hop's composition.
    map(tick = Date.now(), teleport = false) {
      if (teleport) keep(rhythm.wings, tick, 8);
      else { rhythm.kills.length = 0; ttk.clear(); firstShot.clear(); } // another map: its own rhythm and its own monsters
      if (!on) return;
      if (exec) endExec(tick, true); // the teleport is first: it cuts, the execution's overlay goes in 120 ms
      foe = null; attackers = new Map(); dead = resting = false; lastHit = -1e9; travelUntil = 0;
      if (teleport && (fast = rhythmFast(tick))) { startHop(tick); return; }
      if (hop) { hop = null; optic.damage = 1; }
      fast = false;
      if (!teleport || tick - styleAt >= LIMITS.styleMinMs) drawStyle(tick);
      want(teleport ? 'teleport' : 'arrive', tick);
    },
    hold(tick = Date.now()) { holdUntil = tick + HOLD_MS; },
    // One sight event, as the feed got it (only ids, types and cells are read).
    event(event, tick = Date.now()) {
      const self = selfId(), blow = (event.e === 'act' || event.e === 'skl') && !(event.e === 'act' && event.ty >= PICKUP && event.ty <= STAND);
      const heroAt = blow && event.s === self && event.t !== self && event.t ? event.t : null; // the hero's blow at a foe
      const killed = event.e === 'out' && event.why === DEAD && event.id !== self && firstShot.has(event.id);
      const cast = event.e === 'cast' && event.s === self && event.t && event.t !== self ? event.t : null; // 包 2: a caster's cast at a foe
      if (!on) { if (heroAt !== null) learnShot(heroAt, tick); if (cast !== null) learnShot(cast, tick); if (killed) learnKill(event.id, tick); return; }
      if (heroAt !== null) heroShot(event, heroAt, tick);
      if (cast !== null) engage(cast, tick);
      if (killed) heroKill(event.id, tick);
      if (fast) { // 連殺模式: the hop's long take; only who hits the hero (被圍) and the hero's death are read besides
        if (event.e === 'out') attackers.delete(event.id);
        if (blow && event.t === self && event.s !== self) attackers.set(event.s, tick);
        if (blow && (event.s === self || event.t === self)) lastHit = tick;
        if (event.e === 'out' && event.id === self && event.why === DEAD) { offFast(); dead = true; want('death', tick); }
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
      for (const [id, seen] of attackers) if (tick - seen > SWARM_WINDOW_MS) attackers.delete(id);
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
    diagnostics: () => ({ on, style, beat, shot: shot.id, mood, foe, pending: pending?.name ?? null, fast, hop: hop?.comp.id ?? null, exec: exec?.kind ?? null, chain: chain.n, ...counts }),
  };
}
