// G8L-211 沉浸模式: the director's tables (the styles' shots, 連殺's hops and executions, R22's inserts and safe box), its bounds
// (INDOOR, LIMITS) and its lens maths (screenOf, eyeProjection), out of odin-immersive.mjs (R22: its structure budget). Plain data and pure functions; odin-immersive.mjs exports
// them on, so every caller reads them where it did.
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
// R22 (12/08 user: 近戰沉浸怎麼都沒有看到之前說的視角了，例如怪物視角？): the eyes DESIGN-CINEMA v2 §4.1 / §4.3 laid out and 包 1-2 left out, as
// inserts: a cut away from the shot on the screen to another eye, rigid while it lasts (the eye is a place: nothing turns, nothing pans), and a
// hard cut back. Neither spends the ration (tryIns): the kinds' own gaps bound them. Legacy's own first person is the model (Camera.js:
// 436-449: the eye at the entity, its sprite hidden, a wider lens), from another entity. eye: whose eye (foe: the foe in hand, next: the one
// the hero has not fought yet, hero); h: x the sprite's height (hook eye); z: zoom (the camera zoom / 2 cells behind the eye, Camera.js:538);
// side: cells to the screen's right; p: below 190 looks up (Legacy's third person goes to 175, Camera.js:33); hide: the eye's own sprite.
//   ots 怪物越肩 (the user's 第三人稱怪物視角, R22 第 5 點: the main one, every 10-15 s, 2-4 s): behind and above the foe's shoulder, the foe's back
//     in the foreground, the hero coming on and striking towards the lens; it stays through the exchange and ends 0.6 s after the kill (minMs at
//     least), or maxMs.
//   bystander 旁觀的下一隻 (X4, the user's quote 3): low behind the next prey (the nearest monster no one fights, as the farm's nearest-target pick
//     would take it), the frame still while the hero kills the other one and walks to it; the first blow at it cuts back (a wrong guess ends it
//     too: it got away).
//   pov 怪物第一人稱 (X3, the user's quote 2: now and then): the foe's eye, low, its sprite hidden, on the hero seen huge. Ends with the foe, or maxMs.
//   fpv 第一人稱命中 (B2, the user's quote 4): the hero's own eye (hidden), on the foe: the shot seen land. Ends 0.6 s after the kill, or maxMs.
export const INSERTS = Object.freeze({
  ots: Object.freeze({ id: 'ots-foe', eye: 'foe', p: 196, z: 15, fov: 30, side: 0.5, hide: false, minMs: 2000, maxMs: 4000, gapMs: 10000 }),
  bystander: Object.freeze({ id: 'by-next', eye: 'next', p: 186, z: 16, fov: 30, side: 0.5, hide: false, maxMs: 7000, gapMs: 25000 }),
  pov: Object.freeze({ id: 'pov-foe', eye: 'foe', p: 176, z: 3, fov: 50, side: 0, hide: true, maxMs: 1400, gapMs: 20000 }),
  fpv: Object.freeze({ id: 'fpv-hero', eye: 'hero', p: 180, z: 3, fov: 40, side: 0, hide: true, maxMs: 1500, gapMs: 20000 }),
});
// Which a kit tries on a new foe, the most overdue first (time since its last over its own gap), ties in this order (a blade's walk up to its foe tries ots alone). gapMs: from one insert's end to the next one's
// start (not on every monster); minTtkMs: the foe's class is known (COMBO_MODE.predictMin kills seen) to take this long from the first blow to
// the kill, so the insert is seen before it (the gunslinger's 0.3 s is left to its executions); near / far: the next prey's ring (v2 X4: 4-10 cells); stray: the hero this far from the watcher is the wrong guess; tailMs: an
// insert is held this long after its kill; rackMs: the bystander's focus racked from it to the hero after the other one's kill.
export const KIT_INSERTS = Object.freeze({ melee: ['bystander', 'ots', 'pov'], magic: ['bystander', 'ots', 'pov'], bow: ['fpv', 'bystander', 'ots', 'pov'], gun: ['fpv', 'bystander', 'ots', 'pov'] });
export const INSERT = Object.freeze({ gapMs: 1250, minTtkMs: 1500, near: 4, far: 10, stray: 13, tailMs: 600, rackMs: 800 });
// R22 第 7 點 (12/08 user, 真機: 鏡頭至少要看到怪物跟角色吧／也不知道角色在打什麼怪): every view holds the hero and the foe in hand inside the safe
// box, in NDC of the panel: |x| <= x, bottom..top up the screen (the bars, the top button row and the bottom row left out); a sprite's middle is
// lift units over its feet. Only an eye of its own (pov: the foe's, fpv: the hero's; 1.5 s at most) and the split's stills leave one out.
// Where the view leaves one out, the look point goes to the two's middle and the zoom steps out (zoomStep) until both are in (Legacy's 325 at
// most); a cut takes that at once, a move no faster than the LIMITS (with the move's own: the sum is held to the ceiling).
export const SAFE = Object.freeze({ x: 0.8, top: 0.5, bottom: -0.62, lift: 1.2, zoomStep: 1.05, far: 16, margin: 0.85, reframeS: 0.25, reframeGapMs: 500 });
// Where a map point (x, y, altitude) is drawn, in NDC, for Legacy's view (Camera.update, Renderer/Camera.js:536-551: translateZ((altitudeFrom 0 -
// zoom) / 2) x rotateX(height) x rotateY(turn) x translate(-look), the world being (x, -altitude, y), SpriteRenderer.vs) and a centred
// perspective of fov at aspect (Renderer.resize :307). null: behind the eye.
// panel (the eye's, odin-rbl-stage fitted; eyeProjection): its centre off the canvas's and its scale move every point as Legacy's projection does.
export function screenOf(yaw, pitch, zoom, look, point, fov, aspect, panel = null) {
  const dx = point[0] - look[0], dy = (look[2] ?? 0) - (point[2] ?? 0), dz = point[1] - look[1], a = (yaw * Math.PI) / 180, b = (pitch * Math.PI) / 180;
  const x = dx * Math.cos(a) + dz * Math.sin(a), z1 = -dx * Math.sin(a) + dz * Math.cos(a);
  const y = dy * Math.cos(b) - z1 * Math.sin(b) + SAFE.lift, z = dy * Math.sin(b) + z1 * Math.cos(b) - zoom / 2;
  if (z > -0.5) return null;
  const f = 1 / Math.tan((fov * Math.PI) / 360), k = panel?.height > 0 ? panel.scaleH / panel.height : 1;
  const sx = panel?.width > 0 ? (2 * panel.cx) / panel.width - 1 : 0, sy = panel?.height > 0 ? 1 - (2 * panel.cy) / panel.height : 0;
  return [(k * (f / aspect) * x) / -z + sx, (k * f * y) / -z + sy];
}
export const inSafe = (s, k = 1) => s !== null && Math.abs(s[0]) <= SAFE.x * k && s[1] <= SAFE.top * k && s[1] >= SAFE.bottom * k;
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
