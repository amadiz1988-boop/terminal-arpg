// G8L-211 town explore W1+W2 (g211-town-explore DESIGN §2, §3, §7, §16): the player's own walk in a town while the Odin eye is fully open.
// Native decides everything (#318): it pushes explore {allowed, dir, near[<=3]} and walks the body itself; this page only shows a stick and an
// "enter" card, and sends a command when the direction changes (explore_move), every 5 s while held (keepalive), on release, and on enter.
// Upstream: Legacy UI/Components/JoystickUI/JoystickCharacterControl.js:24-45 (screen x, -y turned by -Camera.direction * 45 deg, JoystickAxisInput.js:29)
// and JoystickPollingLoop.js:13 (a 100 ms resend); Native holds the direction and re-walks on that beat, so the page sends changes only (DESIGN §1).
// Legacy's phone stick (MobileUI.js:1192-1245) asks every 100 ms for the cell tileSize (3) ahead of where the hero stands and sends it when it
// changed; Native's explore_step does that same ask (kLegCells 3, kTickMs 100) on the body, so the held direction is the whole request. As
// upstream, the hero is not moved here: it walks Native's pushed path (ZC_NOTIFY_PLAYERMOVE, the stage's EntityWalk walkTo; 12/06 user: #756's
// own-walk guess pulled the hero back, so it is gone).
// Touch drags follow the project's own setPointerCapture drags (kafra-surface.mjs:36, lobby-eye.mjs:39); Legacy has no touch stick (Gamepad API only).
// G8L-211 explore touch (12/08 user: 跟競品一樣): the stick floats - a press on the picture's empty lower-left (stickArea) or on the resting ring
// becomes the stick where the finger is once it drags DRAG_SLOP px, and goes back to its corner when let go; a press let go within TAP_MS without
// that drag is a tap: the floor cell under it (the stage's pick, Legacy's floor ray) is sent as explore_move {x, y}, Native walks there (Legacy's
// click, Engine/MapEngine.js:1068-1094) and pushes the cell as the field's to, which the stage marks with Legacy's GridSelector (mark). A tap on the
// rest of the picture walks too. Buttons and bars are not the picture, so they never start either (星語仙境 myro-ui.js: the same 14 px / 600 ms).
import { commandOutcome } from './command-outcome.mjs';
import { commandPath, requestCommandJson } from './command-post.mjs';
import { stateFetch } from './state-write.mjs';
import { STICK_FOLLOW, createGrip, followOn, thumbDeg } from './odin-stick-follow.mjs';
import { shipWarpId } from './odin-ship-lines.mjs';

export const DEAD_ZONE = 8, TRAVEL = 38; // px from the ring's centre (DESIGN §2; 12/05 user: the knob goes 38 px at most)
// Native admits 8 explore commands per character per second (persistent_agent_explore.hpp kRatePerSecond): one per 125 ms at most. 150 (stick
// feel, RESEARCH.md): a turn waits that long and only its last direction goes, and POSTs bunched by ±30 ms of uplink jitter stay under the 8.
export const SEND_GAP_MS = 150, KEEPALIVE_MS = 5000; // Native ends a held walk after 10 s without one (kKeepaliveMs)
export const TURN_MS = 100, LOOK_SLOP = 10, EDGE = 20; // Legacy re-reads a held stick every 100 ms (JoystickPollingLoop.js:13); a drag is a turn past 10 px (Mobile.js:349)
export const PINCH_SLOP = 10; // two fingers zoom once their gap has changed by more than 10 px (Mobile.js:356)
export const NAV_BACK_MS = 1200; // 12/06 R-版面 5 (user): the bottom bar comes back this long after the stick is let go
export const DRAG_SLOP = 14, TAP_MS = 600; // a press is the stick past 14 px, a tap when let go sooner than 600 ms without that (星語仙境)
// Where a press on the picture is the stick: the lower left (a phone upright: left half, below 45 % of the height; turned: the left 40 %).
export const stickArea = (x, y, width, height) => (height > width ? x < width * 0.5 && y > height * 0.45 : x < width * 0.4);
export const ENTER_ARM_MS = 20000; // the map change an enter asked for shows Legacy's loading screen if it comes within this
const RATE_LIMITED = 'EXPLORE_RATE_LIMITED', HUB_BUSY = 'MOVE_HUB_BUSY'; // HUB_BUSY: the move-direct hub write was refused (503), send again
const QUIET = new Set([RATE_LIMITED, 'EXPLORE_EYE_CLOSED', 'EXPLORE_WARP_UNKNOWN']); // DESIGN §4.4: the page's own state, not shown
// G8L-211 move direct: n, this page's walk input counter (one per page load, shared by every stick instance): Native drops an n not above the
// last one of the same viewer token, so a late POST cannot turn a release back into a walk. The DB path ignores it.
let moveN = 0;
const ACTIONS = new Set(['explore_move', 'explore_enter']);
const DRONE_KEYS = { Space: 1, ShiftLeft: -1, ShiftRight: -1, Escape: 0 }; // 空拍機開著時才吃（PLAN §5.1 鍵盤列）
const KEYS = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
export const STICKDBG_KEY = 'ghost-island.stickdbg.v1', STICKDBG_PRESSES = 30, STICKDBG_ROWS = 3000; // ?stickdbg=1, see stickTrace
const HINT_KEY = 'ghost-island.explore-hint.v4'; // v2: the camera drag joined the hint, v3 the pinch, v4 the sky (a drag up): a player who saw the last one reads it once more

// A screen offset (y down) as rAthena's direction (path.hpp:16-27: 0 north, 1 north-west ... 6 east, 7 north-east), turned by Legacy's camera.
// null inside the dead zone. Legacy turns the map vector (x, -y) by -Camera.direction * 45 deg with its gl-matrix 2 mat2.rotate, which turns
// clockwise (vendor/rbl/Vendors/gl-matrix.js:1859-1866): counter-clockwise by the camera's steps, so in rAthena's counter-clockwise steps it is
// plus the camera's (12/06: checked against the cell Legacy's camera draws above the hero, test-g211-odin-camera-drag stickTable; #748 had minus).
// G8L-211 stick feel (12/06 user: 左右左右 - a thumb never sits exactly on up, it rests on the edge of two sectors; RESEARCH.md): Legacy's stick
// is analog (MobileUI.js:1208-1226) and Native walks one of rAthena's 8, so the snap is ours. On the screen the 4 straight sectors are
// CARDINAL_DEG wide and the diagonals the rest (30), and held (the direction already walked) stays until the thumb is HYSTERESIS_DEG past its
// sector's edge, so a thumb resting on an edge sends one direction, not two in turn.
export const CARDINAL_DEG = 60, HYSTERESIS_DEG = 10;
const half = screen => (screen % 2 ? 90 - CARDINAL_DEG : CARDINAL_DEG) / 2;
export function stickDir(dx, dy, camera = 0, held = null) {
  if (!(Math.hypot(dx, dy) > DEAD_ZONE)) return null;
  const deg = Math.atan2(-dx, -dy) * 180 / Math.PI, cam = camera | 0, off = to => ((((deg - to * 45) % 360) + 540) % 360) - 180;
  if (Number.isInteger(held) && held >= 0 && held < 8) {
    const screen = (((held - cam) % 8) + 8) % 8;
    if (Math.abs(off(screen)) <= half(screen) + HYSTERESIS_DEG) return held;
  }
  const straight = Math.round(deg / 90) * 2;
  const screen = Math.abs(off(straight)) <= CARDINAL_DEG / 2 ? straight : Math.floor(deg / 90) * 2 + 1;
  return (((screen + cam) % 8) + 8) % 8;
}
// WASD / arrows held: the sum of their vectors (two keys = a diagonal), null when none or they cancel out.
export function keysDir(codes, camera = 0) {
  let x = 0, y = 0;
  for (const code of codes) { const v = KEYS[code]; if (v) { x += v[0]; y += v[1]; } }
  return stickDir(x * 100, y * 100, camera);
}

// ?stickdbg=1 (G8L-211 stick feel): this phone keeps its own thumb tracks in its localStorage - each press's offsets from the ring's centre with
// the camera, and the directions sent, ms from the press; the last STICKDBG_PRESSES presses, STICKDBG_ROWS rows each - and a link saves them as
// JSON for the replay (scripts/test-g211-odin-stick-feel.mjs). Nothing is uploaded and no request is made; without the flag nothing is kept.
function stickTrace(view, storage, now, camera) {
  const off = { press() {}, point() {}, sent() {}, end() {}, remove() {} };
  if (!/[?&]stickdbg=1(&|$)/.test(view.location?.search ?? '') || !storage) return off;
  const load = () => { try { const v = JSON.parse(storage.getItem(STICKDBG_KEY)); return Array.isArray(v?.presses) ? v.presses : []; } catch { return []; } };
  const save = () => { try { storage.setItem(STICKDBG_KEY, JSON.stringify({ v: 1, presses: [...load().filter(row => row?.at !== press.at), press].slice(-STICKDBG_PRESSES) })); } catch { /* full or private */ } };
  let press = null, t0 = 0, done = false;
  const ms = () => Math.round(now() - t0), r1 = n => Math.round(n * 10) / 10;
  const link = Object.assign(view.document.createElement('a'), { className: 'odin-explore-stickdbg', textContent: '匯出搖桿軌跡', href: '#' });
  link.style.cssText = 'position:fixed;left:8px;top:8px;z-index:9;font:12px sans-serif;color:#fff;background:#0008;padding:4px 6px';
  link.addEventListener('click', () => {
    if (link.href.startsWith('blob:')) view.URL.revokeObjectURL(link.href); // G8L-211 leak-guard: one export at a time
    link.href = view.URL.createObjectURL(new view.Blob([JSON.stringify({ v: 1, ua: view.navigator.userAgent, presses: load() })], { type: 'application/json' }));
    link.download = `stickdbg-${Date.now()}.json`;
  });
  view.document.body.append(link);
  return {
    press() { if (press && !done) save(); t0 = now(); done = false; press = { at: Date.now(), p: [], s: [] }; },
    point(dx, dy) { if (press && !done && press.p.length < STICKDBG_ROWS) press.p.push([ms(), r1(dx), r1(dy), camera() | 0]); },
    sent(dir) { if (press && press.s.length < STICKDBG_ROWS) { press.s.push([ms(), dir]); if (done) save(); } },
    end() { if (press && !done) { done = true; press.p.push([ms(), null, null, camera() | 0]); save(); } },
    remove() { link.remove(); },
  };
}
const defaultPost = (charId, body) => requestCommandJson(stateFetch, commandPath(charId), { method: 'POST', charId,
  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// The stick stays in the bottom-left corner (12/05 user): only a press inside its ring steers; a thin white ring and knob, no glass, no fill.
const MARKUP = `<div class="odin-explore-zone"><div class="odin-explore-stick is-rest"><div class="odin-explore-knob"></div></div><div class="odin-explore-room" hidden></div><div class="odin-explore-hintrow"><div class="odin-explore-hint" hidden>按住拖動移動・全螢幕拖曳轉視角（往上看天空）、兩指縮放・點兩下回正</div><button type="button" class="odin-explore-help" aria-label="飛行教學" title="飛行教學" hidden>?</button></div></div>
<button type="button" class="odin-explore-enter" hidden><span class="odin-explore-shadow"></span><span class="odin-explore-slab">
<span class="odin-explore-edge r"></span><span class="odin-explore-edge b"></span><span class="odin-explore-face"></span>
<span class="odin-explore-text"><span class="odin-explore-blk"><span class="odin-explore-t1">ENTER · 進入</span><span class="odin-explore-t2"></span></span></span></span></button>`;

// win: the eye's window (odin-eye.js mount: class odin-eye-full and data-odin-eye="open" while fully open). charId / viewerToken: the page's.
// mapName(code): the page's map display name. camera(): Legacy's Camera.direction (0 when the stage is absent). arm(ms): the stage shows
// Legacy's loading screen for a map change within ms (0 disarms). notify(code): a refusal the player should read. commands: StateDelta.commands.
// look(x, y): a finger on the picture turns Legacy's camera (the stage's cameraLook; null lets go). zoom(px): two fingers on it spread by px
// (closer: negative) zoom it in (the stage's cameraZoom). nav(): the page's bottom bar (mobile-nav.js #gameNavigation), slid away while steering.
// pick(x, y): the map cell {x, y} under a point of the screen (the stage's explorePick; null: none). mark(cell): the stage draws Legacy's GridSelector
// on Native's walk cell (exploreMark; null takes it away). wipe(x, y): the lens glass (odin-glass, the user's 12/09 ①) has fog / water under a press
// there, so that finger wipes the glass and does not turn the camera (the stage's glassClaims). rub(id, x, y): that finger is at (x, y) (null: let go;
// the stage's glassRub), in full screen and in the window alike.
// drone(): G8L-211 城鎮空拍機（g211-drone-cam PLAN §5.1）：空拍機開著時舞台的操作面 { stick(x, y), lift(v), home() }（odin-rbl-stage drone），否則 null。
// 開著時搖桿與 WASD 是空拍機的連續向量（螢幕右、下，長度 ≤ 1），Space 上升、Shift 下降、Esc 回到角色；不送任何角色指令、點地不走、不出進入卡。
// follow：G8L-211 搖桿帶動鏡頭（odin-stick-follow.mjs）{ yaw()：鏡頭的左右角，null＝鏡頭不是玩家的；turn(deg, held)：拇指的角度給鏡頭；on()：試玩頁自己決定開關 }。
// 只在全螢幕；關著時下面每一條都照原本的。
// 原廠 JoystickCharacterControl.js:24-45 只把搖桿換成 8 方向走路；空拍機沒有原廠對應，手勢判定照用這裡原有的。
export function createOdinExplore({ drone = () => null, doc = globalThis.document, win, charId, viewerToken, mapName = code => code, camera = () => 0, arm = () => {}, look = () => {}, zoom = () => {}, nav = () => doc.getElementById('gameNavigation'),
  notify = () => {}, commands = null, post = defaultPost, storage = null, now = () => performance.now(), aim = () => undefined, person = () => false, pick = () => null, mark = () => {}, wipe = () => false, rub = () => {}, follow = null }) {
  const view = doc.defaultView;
  const layer = doc.createElement('div');
  layer.className = 'odin-explore'; layer.hidden = true; layer.innerHTML = MARKUP;
  doc.body.append(layer);
  const $ = selector => layer.querySelector(selector);
  const zone = $('.odin-explore-zone'), stick = $('.odin-explore-stick'), knob = $('.odin-explore-knob'), hint = $('.odin-explore-hint'), help = $('.odin-explore-help');
  const enter = $('.odin-explore-enter'), label = $('.odin-explore-t2');
  // loading: Legacy's stage loads another map (mapLoading); upstream has no stick then (MapRenderer.js:153 removeComponents, JoystickUI.js:28-30).
  let full = false, allowed = false, loading = false, near = [], shown = false, locked = false, scrollY = 0;
  // room: the character sits in a chat room (Native's chatroom field). rAthena refuses its walk there (clif_parse_WalkToXY pc_cant_act); Legacy
  // shows no joystick for a body that cannot act, so the ring stays as a locked ring with the reason and nothing is sent (G8L-211 chat room P1).
  let room = false;
  const roomNote = layer.querySelector('.odin-explore-room');
  // want: the direction the player holds (null = released). sent: what Native was last told (undefined = unknown, send again).
  let want = null, sent = null, lastAt = -Infinity, timer = null, keepTimer = null, latestId = null, enterId = null, armed = false;
  let shipEnter = null; // The matching receipt and the map load can finish in either order.
  // walkUntil / walkName: the other arm, a held walk near an open warp (Native #325 steps the body onto it); kept past the stick until it runs out or a map loads.
  let walkUntil = 0, walkName = '';
  let pointer = null, captured = false, origin = null, sx = 0, sy = 0, beatTimer = null, looker = null, lookX = 0, lookY = 0, turning = false, rubber = false; // rubber: the camera finger is the glass's (wipes, never turns)
  // pincher: a second finger on the picture (12/06 2nd package); ax/ay, bx/by: the two fingers now; gap: their distance last zoomed at; pinched:
  // this press has pinched, so the finger left does not turn (Legacy's gesture ends with a finger lifted, Mobile.js:280-284).
  let pincher = null, ax = 0, ay = 0, bx = 0, by = 0, gap = 0, zooming = false, pinched = false;
  // explore touch: press, a finger down that is not yet the stick ({id, x, y, t, el}: el holds its capture); tapper, a finger on the picture that may
  // be a tap ({id, x, y, t, aimed}); capture, the element holding the stick's finger; tapId, the last tap's command; to, the walk cell marked ("x,y").
  let press = null, tapper = null, capture = zone, tapId = null, to = '', walkTo = null;
  const keys = new Set();
  let leading = false, followed = follow !== null && followOn(view); const grip = createGrip(stickDir);
  const followChanged = () => { followed = follow !== null && followOn(view); };
  const unlead = () => { if (leading) { leading = false; grip.reset(); follow.turn(null, false); } };
  // 搖桿或鍵盤的位移照現在的鏡頭換成世界方向，也告訴鏡頭拇指偏多少；undefined＝這次不帶鏡頭，照原本的走法
  function lead(x, y) {
    const yaw = follow !== null && (follow.on?.() ?? followed) && screen() ? follow.yaw() : null;
    if (!Number.isFinite(yaw)) { unlead(); return undefined; }
    const dir = grip.read(x, y, yaw);
    leading = true; follow.turn(dir === null ? null : thumbDeg(x, y), true);
    return dir;
  }
  const leadKeys = () => { if (!keys.size) { unlead(); return undefined; } let x = 0, y = 0; for (const code of keys) { x += KEYS[code][0]; y += KEYS[code][1]; } return lead(x * 100, y * 100); };
  const lifts = new Set(); // 空拍機的升降鍵（Space、Shift）
  const trace = stickTrace(view, storage, now, camera);
  const screen = () => doc.documentElement.classList.contains('odin-fs');
  // 空拍機：held 的向量送給它；人物如果還在走（進空拍機那一刻搖桿按著）先送一次放開（PLAN §5.1）。回 true＝這次輸入是空拍機的。
  const pad = () => { try { return drone() ?? null; } catch { return null; } };
  const piloted = () => pad()?.auto?.() === true; // 自動探索中：不顯示搖桿、左下角也是畫面（拖曳換視角）
  const unit = v => Math.max(-1, Math.min(1, v));
  function fly(p = pad()) {
    if (!p) return false;
    unlead();
    if (want !== null) steer(null);
    let x = 0, y = 0;
    if (pointer !== null) { if (Math.hypot(sx, sy) > DEAD_ZONE) { x = unit(sx / TRAVEL); y = unit(sy / TRAVEL); } }
    else for (const code of keys) { const v = KEYS[code]; if (v) { x += v[0]; y += v[1]; } }
    const n = Math.hypot(x, y);
    if (n > 1) { x /= n; y /= n; }
    p.stick(x, y);
    return true;
  }

  function post1(body, failed) {
    const cid = charId(), token = viewerToken();
    if (!(cid > 0) || !token) return null;
    const id = globalThis.crypto.randomUUID();
    post(cid, { ...body, commandId: id, viewerToken: token, expectedRevision: 0 }).catch(error => failed(id, error?.code));
    return id;
  }
  function send(dir) {
    lastAt = now(); sent = dir; trace.sent(dir);
    moveN += 1;
    latestId = post1(dir === null ? { action: 'explore_move', n: moveN } : { action: 'explore_move', dir, n: moveN }, moveFailed);
    if (latestId === null) sent = undefined;
    view.clearTimeout(keepTimer);
    keepTimer = dir === null ? null : view.setTimeout(() => { keepTimer = null; sent = undefined; request(); }, KEEPALIVE_MS);
  }
  function flush() {
    timer = null;
    if (want !== sent) send(want);
  }
  // At most one command per SEND_GAP_MS; a quick turn sends only the last direction.
  function request() {
    if (timer !== null) return;
    const wait = lastAt + SEND_GAP_MS - now();
    if (wait <= 0) flush(); else timer = view.setTimeout(flush, wait);
  }
  // Legacy shows its loading screen on every map change (MapRenderer.js:169 -> UI/Background.js:254-265); here only an asked-for one does, so a
  // walk held while the enter card offers a warp arms it too, with the card's name (never away from a warp: the rainbow bridge has its own).
  function walkArm() {
    if (want === null || !near[0]) return; // nothing is held while the stick is hidden (render lets go)
    walkUntil = now() + ENTER_ARM_MS; walkName = label.textContent;
    arm(ENTER_ARM_MS, walkName);
  }
  // The enter's arm goes; the walk's, if any, stays for the time it has left.
  function disarmEnter() {
    armed = false; enterId = null; shipEnter = null;
    const left = walkUntil - now();
    if (left > 0) arm(left, walkName); else arm(0);
  }
  function settleShipEnter() {
    if (shipEnter?.confirmed && shipEnter.arrived) {
      // The stage has already taken care of the loading screen.
      armed = false; enterId = null; shipEnter = null;
    }
  }
  function steer(dir) {
    if (dir !== null && armed) disarmEnter(); // pushing the stick on the way to a warp cancels the enter (DESIGN §7)
    if (dir === want) return;
    want = dir;
    walkArm();
    navSteer(dir);
    request();
  }
  function moveFailed(id, code) {
    if (id !== latestId) return;
    sent = undefined;
    if (code === RATE_LIMITED) request(); else if (code === HUB_BUSY) request(); else if (code && !QUIET.has(code)) notify(code);
  }
  // A tap's refusal is said as the stick's is; nothing is sent again (the next tap is the player's).
  function tapFailed(id, code) {
    if (id === tapId && code && !QUIET.has(code)) notify(code);
  }
  function tap(x, y, aimed) { // aimed：按下那一刻點到的人（走動的人放開時已經走開了）
    if (pad()) return; // 空拍機：點地不叫人物走
    if (!shown || pointer !== null || keys.size) return;
    if (person(x, y, aimed)) return true; // 點到居民：跟他說話，不走過去，也不算鏡頭的一下（連點他兩下不會把鏡頭轉正）
    const cell = pick(x, y);
    if (!Number.isSafeInteger(cell?.x) || !Number.isSafeInteger(cell?.y) || cell.x < 0 || cell.y < 0 || cell.x > 1023 || cell.y > 1023) return;
    tapId = post1({ action: 'explore_move', x: cell.x, y: cell.y }, tapFailed);
  }
  // Native's walk cell (explore field to) to the stage's marker, only when it changed.
  function marker(cell) {
    const key = cell ? `${cell[0]},${cell[1]}` : '';
    if (key === to) return;
    to = key;
    mark(cell ? { x: cell[0], y: cell[1] } : null);
  }
  function enterFailed(id, code) {
    if (id !== enterId) return;
    disarmEnter();
    if (code && !QUIET.has(code)) notify(code);
  }
  const unsubscribe = commands?.subscribe?.(command => {
    if (!ACTIONS.has(command?.action)) return;
    const outcome = commandOutcome(command);
    if (outcome === 'PENDING' || outcome === 'UNCERTAIN') return;
    if (outcome === 'CONFIRMED') {
      if (shipEnter && command.action === 'explore_enter' && command.commandId === enterId) {
        shipEnter.confirmed = true;
        settleShipEnter();
      }
      return;
    }
    (command.action === 'explore_enter' ? enterFailed : command.commandId === tapId ? tapFailed : moveFailed)(command.commandId, command.reasonCode);
  }) ?? null;

  function knobAt(x, y) { knob.style.transform = x || y ? `translate(${x}px, ${y}px)` : ''; }
  // What the held stick or keys ask for, read against the camera now.
  const held = () => { const led = pointer !== null ? lead(sx, sy) : leadKeys(); return led !== undefined ? led : pointer !== null ? stickDir(sx, sy, camera(), want) : keysDir(keys, camera()); };
  // While the stick or a key is held, the walk is read again every TURN_MS so a camera turned meanwhile turns it (JoystickPollingLoop.js:13,
  // MobileUI.js:1208-1221); only a changed direction is sent (DESIGN §1: Native keeps walking the one it has).
  function beat() {
    const on = pointer !== null || keys.size > 0;
    // The browser lets go of a finger's capture whenever the finger ends or is taken (up, cancel, a system gesture), even if no event reaches us;
    // a pointer we hold without its capture is a finger that is gone: let go (the stick-stuck fix, reads the truth every beat as Legacy polls).
    if (on && beatTimer === null) beatTimer = view.setInterval(() => { if (pointer !== null && captured && capture.hasPointerCapture?.(pointer) === false) { release(); return; } if (fly()) return; const dir = held(); if (dir !== want) steer(dir); }, TURN_MS);
    else if (!on && beatTimer !== null) { view.clearInterval(beatTimer); beatTimer = null; }
  }
  // 12/10 stick stuck (user: 搖桿固定在卡死前的方位): the owner is cleared FIRST, so nothing below (a throwing releasePointerCapture or trace) can leave
  // `pointer` set - a set pointer ignores every later press. Legacy keeps no per-finger id either: it reads the current touch list each time
  // (Core/Mobile.js:271-273 touches.length === 0; :401 touchcancel), so a lost id can never outlive the finger.
  function release() {
    const id = pointer, el = capture, p = press;
    pointer = null; captured = false; origin = null; press = null; tapper = null;
    if (id !== null) { try { if (el.hasPointerCapture?.(id)) el.releasePointerCapture(id); } catch { /* the finger is gone already */ } trace.end(); }
    if (p !== null) { try { if (p.el.hasPointerCapture?.(p.id)) p.el.releasePointerCapture(p.id); } catch { /* the finger is gone already */ } }
    unlead();
    zone.classList.remove('is-float');
    stick.classList.remove('is-active'); stick.classList.add('is-rest'); knobAt(0, 0);
    if (lifts.size) { lifts.clear(); pad()?.lift(0); } // 放手（含失焦、切走）時升降也歸零
    if (fly()) { beat(); return; } // 空拍機：放開搖桿是停空拍機，不叫人物走
    steer(keys.size ? keysDir(keys, camera()) : null);
    beat();
  }
  // The camera finger lets go; a press that never became a drag is a tap, and two taps within 500 ms on one spot are Legacy's double click back
  // to straight (Camera.js:322-346), so a tap is handed to the camera as a press and a release.
  function lookEnd(tap) {
    if (looker === null) return;
    for (const id of [looker, pincher]) if (id !== null && win.hasPointerCapture?.(id)) win.releasePointerCapture(id);
    if (tap && !turning) look(lookX, lookY);
    look(null);
    looker = pincher = null; turning = pinched = rubber = false;
  }
  // A second finger on the picture: the turn stops (Mobile.js:250-254, a gesture) and the two fingers' gap zooms (Mobile.js:355-363).
  function pinchStart(event) {
    pincher = event.pointerId; bx = event.clientX; by = event.clientY;
    win.setPointerCapture?.(pincher);
    look(null);
    turning = pinched = true; zooming = false; gap = Math.hypot(ax - bx, ay - by); tapper = null;
  }
  function pinchEnd(id) {
    if (win.hasPointerCapture?.(id)) win.releasePointerCapture(id);
    if (id === looker) { looker = pincher; ax = bx; ay = by; }
    pincher = null;
  }
  // 12/06 R-版面 (user: a gap under the top bar): the exploring page is the eye from its top to the screen's bottom (game-glass.css), so the
  // page is locked at its top - a body shifted by the scroll it had (or an iOS overscroll) left a gap above the hunt bar. The eye's top
  // is measured for the CSS once locked and again on a resize (a turn), never while walking.
  function fit() { if (locked) doc.documentElement.style.setProperty('--odin-explore-top', `${Math.max(0, win?.getBoundingClientRect().top ?? 0)}px`); }
  function lock(on) {
    if (on === locked) return;
    locked = on;
    const root = doc.documentElement;
    if (on) { scrollY = view.scrollY; root.classList.add('odin-explore-lock'); fit(); return; } // a fixed body without an offset shows the page's top
    root.classList.remove('odin-explore-lock'); root.style.removeProperty('--odin-explore-top'); view.scrollTo?.(0, scrollY);
  }
  // 12/06 R-版面 5 (user): a held stick slides the phone's floating bottom bar (body.nav-float) out of the way; NAV_BACK_MS after the release it
  // comes back, so a short stop between pushes does not flash it. While away it is aria-hidden and inert. CSS moves it (transform only).
  let navAway = false, navTimer = null;
  function navShow(show) {
    view.clearTimeout(navTimer); navTimer = null;
    const away = !show && doc.body.classList.contains('nav-float');
    if (away === navAway) return;
    navAway = away;
    doc.documentElement.classList.toggle('odin-explore-steer', away);
    const bar = nav();
    if (bar) { bar.inert = away; if (away) bar.setAttribute('aria-hidden', 'true'); else bar.removeAttribute('aria-hidden'); }
  }
  function navSteer(dir) {
    if (dir !== null) navShow(false);
    else if (navAway && navTimer === null) navTimer = view.setTimeout(() => navShow(true), NAV_BACK_MS);
  }
  function render() {
    const show = full && allowed && !loading;
    lock(full && allowed); // the page stays still under a loading map too
    if (show !== shown) {
      shown = show;
      layer.hidden = !show;
      if (!show && !allowed) { // Native has ended the walk itself: nothing to stop, nothing to keep alive, no map change to wait for
        want = null; sent = null; view.clearTimeout(timer); view.clearTimeout(keepTimer); timer = keepTimer = null;
        if (armed) disarmEnter();
      }
      if (!show) { keys.clear(); release(); navShow(true); } else if (!storage?.getItem?.(HINT_KEY)) { hint.hidden = false; try { storage?.setItem?.(HINT_KEY, '1'); } catch { /* private mode */ } }
    }
    if (!allowed && shipEnter) disarmEnter(); // The adventure panel may already be hidden.
    marker(show ? walkTo : null); // 掛機中 (not allowed) or a loading map: no marker, as no stick
    help.hidden = !(show && !room && pad()) || piloted(); // 「?」：空拍機開著才有，重播飛行教學
    layer.classList.toggle('is-room', room); layer.classList.toggle('is-piloted', piloted());
    roomNote.hidden = !(show && room);
    if (room) hint.hidden = true; // the room note takes the hint's place
    const offer = show && !room && !pad() ? near[0] : null; // 空拍機開著不出進入卡（進室內是第 2 包）
    enter.hidden = !offer;
    if (offer) label.textContent = mapName(offer.dst) ?? offer.dst;
    walkArm();
  }
  function eyeChanged() {
    full = win?.classList.contains('odin-eye-full') === true && win.dataset.odinEye === 'open' && (!panel || panel.classList.contains('active'));
    render();
  }
  const panel = win?.closest?.('.panel') ?? null; // the page the eye is on: on another page (裝備, 道具) no stick, no hint, no keys and no page lock
  const observer = win ? new view.MutationObserver(eyeChanged) : null;
  observer?.observe(win, { attributes: true, attributeFilter: ['class', 'data-odin-eye'] });
  if (panel) observer.observe(panel, { attributes: true, attributeFilter: ['class'] });

  help.addEventListener('click', () => doc.dispatchEvent(new CustomEvent('odin-drone-tour')));
  // A finger down for the stick (the resting ring, or the picture's lower left): it holds its capture and becomes the stick once it drags.
  function pressStart(event, el) {
    event.preventDefault(); event.stopPropagation();
    press = { id: event.pointerId, x: (ax = event.clientX), y: (ay = event.clientY), t: now(), el };
    tapper = { id: press.id, x: press.x, y: press.y, t: press.t, aimed: aim(press.x, press.y) };
    try { el.setPointerCapture?.(press.id); } catch { /* the finger is gone already: its press stays unowned till the beat or a new finger */ }
    hint.hidden = true;
  }
  // The press dragged past DRAG_SLOP: the stick, centred where the finger went down (the ring floats there until it lets go).
  function engage() {
    pointer = press.id; capture = press.el; captured = capture.hasPointerCapture ? capture.hasPointerCapture(pointer) : false; origin = { x: press.x, y: press.y }; press = null; tapper = null;
    zone.style.setProperty('--fx', `${origin.x}px`); zone.style.setProperty('--fy', `${origin.y}px`); zone.classList.add('is-float');
    trace.press();
    stick.classList.remove('is-rest'); stick.classList.add('is-active');
    beat();
  }
  const far = (event, from) => (event.clientX - from.x) ** 2 + (event.clientY - from.y) ** 2 >= DRAG_SLOP * DRAG_SLOP;
  function pressMove(event) {
    if (tapper !== null && event.pointerId === tapper.id && far(event, tapper)) tapper = null;
    if (press !== null && event.pointerId === press.id) { ax = event.clientX; ay = event.clientY; if (!far(event, press)) return; engage(); }
    move(event);
  }
  // A finger lifts: the stick lets go, or a press / picture finger that never dragged is a tap (let go in time; a cancel is not one). A tap
  // in the stick's area is the camera's tap too, as one elsewhere on the picture is (lookEnd: two of them turn it back, full screen only).
  function pressEnd(event, type) { // 回 true＝這一下點到居民
    let met = false; if (tapper !== null && event.pointerId === tapper.id) {
      const t = tapper; tapper = null;
      if (type === 'pointerup' && now() - t.t < TAP_MS) met = tap(t.x, t.y, t.aimed) === true;
      if (!met && type === 'pointerup' && press !== null && event.pointerId === press.id && screen() && looker === null) { look(t.x, t.y); look(null); }
    }
    if (press !== null && event.pointerId === press.id) {
      if (press.el.hasPointerCapture?.(press.id)) press.el.releasePointerCapture(press.id);
      press = null;
    } else if (event.pointerId === pointer) release();
    return met;
  }
  zone.addEventListener('pointerdown', event => {
    if (!shown || room) return;
    if (pointer === event.pointerId || press?.id === event.pointerId) return;
    // Another finger on the ring while one is held (or still waits as a press): that one may be a ghost (its up never came), and a stick that
    // ignored this press could never be taken back. The newest finger takes it; the old id's later events are ignored by the id check.
    const box = zone.getBoundingClientRect(), centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    if (Math.hypot(event.clientX - centre.x, event.clientY - centre.y) > box.width / 2) return; // the ring only, not its square's corners
    if (pointer !== null || press !== null) release();
    // The resting ring is the stick where it rests, at once (as before 12/08): no drag to wait for, so its feel is the measured one.
    event.preventDefault(); event.stopPropagation();
    try { zone.setPointerCapture?.(event.pointerId); captured = zone.hasPointerCapture ? zone.hasPointerCapture(event.pointerId) : false; } catch { return; } // a finger that cannot be captured is already gone: do not own the stick for it
    pointer = event.pointerId; capture = zone;
    hint.hidden = true;
    origin = centre; trace.press();
    stick.classList.remove('is-rest'); stick.classList.add('is-active');
    move(event);
    beat();
  });
  function move(event) {
    if (event.pointerId !== pointer) return;
    event.preventDefault();
    const dx = (sx = event.clientX - origin.x), dy = (sy = event.clientY - origin.y), k = Math.min(1, TRAVEL / (Math.hypot(dx, dy) || 1));
    knobAt(dx * k, dy * k); trace.point(dx, dy);
    if (fly()) return;
    const led = lead(dx, dy); if (led !== undefined) { steer(led); return; }
    steer(stickDir(dx, dy, camera(), want));
  }
  zone.addEventListener('pointermove', pressMove);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) zone.addEventListener(type, event => pressEnd(event, type));
  const docUp = event => { if (event.pointerId === pointer || event.pointerId === press?.id) release(); }; // the up landed off the zone (capture lost)
  for (const type of ['pointerup', 'pointercancel']) doc.addEventListener(type, docUp);
  // Camera drag (12/06, g211-camera-drag-eval PLAN §3; 12/06 user: in full screen only, html.odin-fs, exploring or watching; the window never
  // turns and leaving full screen puts the camera back, odin-fullscreen.mjs left -> the stage's cameraReset): one finger on the eye's picture
  // (its LOG area, win > .console; not the title bar, a battle panel's log, the minimap or the full-screen bar, and not within EDGE px of a screen side, Safari's back swipe) turns the camera,
  // Legacy's right-button drag (MapControl.js:200-202). Legacy's phone turns with two fingers (Mobile.js:250-254, :346-352); here the other
  // thumb is on the stick, so one finger does it. Past LOOK_SLOP px it is a drag (Mobile.js:349), from where it is then, as Legacy starts it.
  win?.addEventListener('pointerdown', event => {
    const picture = event.target?.closest?.('.console');
    // A second finger while the first still waits in the stick's area: the two are a pinch (Mobile.js:250-254), the first the camera's.
    if (press?.el === win && event.pointerId !== press.id && screen() && looker === null) {
      looker = press.id; lookX = press.x; lookY = press.y; turning = false; press = tapper = null;
    }
    // in a chat room rAthena refuses the walk (pc_cant_act, #803's locked ring): no float and no tap either
    if (shown && !room && picture?.parentElement === win && pointer === null && press === null && looker === null) {
      if (!piloted() && stickArea(event.clientX, event.clientY, view.innerWidth, view.innerHeight)) { pressStart(event, win); return; }
      if (tapper === null && keys.size === 0) tapper = { id: event.pointerId, x: event.clientX, y: event.clientY, t: now(), aimed: aim(event.clientX, event.clientY) };
    }
    if (!screen() || pincher !== null || picture?.parentElement !== win) return; // #log holds text rows only (app.js renderEventDelta)
    if (event.clientX < EDGE || event.clientX > view.innerWidth - EDGE) return;
    if (looker !== null) { pinchStart(event); return; }
    rubber = wipe(event.clientX, event.clientY); // the glass's finger: no turn, but a second finger still pinches with it
    looker = event.pointerId; lookX = ax = event.clientX; lookY = ay = event.clientY; turning = false;
    win.setPointerCapture?.(looker);
  });
  win?.addEventListener('pointermove', event => {
    if ((press !== null && event.pointerId === press.id) || event.pointerId === pointer) { pressMove(event); return; }
    if (tapper !== null && event.pointerId === tapper.id && far(event, tapper)) tapper = null;
    if (event.pointerId !== looker && event.pointerId !== pincher) return; // pointer ids are numbers: none when both are null
    if (!screen()) { lookEnd(false); return; } // full screen ended under the finger: the window does not turn
    if (event.pointerId === looker) { ax = event.clientX; ay = event.clientY; } else { bx = event.clientX; by = event.clientY; }
    if (pincher !== null) {
      const now = Math.hypot(ax - bx, ay - by);
      if (!zooming && Math.abs(now - gap) <= PINCH_SLOP) return;
      zooming = true; zoom(now - gap); gap = now;
      return;
    }
    if (pinched) return;
    if (!turning && Math.abs(event.clientX - lookX) <= LOOK_SLOP && Math.abs(event.clientY - lookY) <= LOOK_SLOP) return;
    turning = true; if (tapper?.id === looker) tapper = null; // 轉鏡頭、擦玻璃：滑過 10 點就不是點人、點地板。the glass's finger dragged: no tap, and still no turn (a press that never moved is a tap as without the glass)
    if (!rubber) look(event.clientX, event.clientY);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) win?.addEventListener(type, event => {
    const met = pressEnd(event, type);
    if (pincher !== null && (event.pointerId === pincher || event.pointerId === looker)) pinchEnd(event.pointerId);
    else if (event.pointerId === looker) lookEnd(type === 'pointerup' && !met);
  });
  // G3 the glass's wipe (PLAN §6, the user's 12/09 ①): a finger that starts on fog / water on the picture (not the stick's area while it shows) wipes
  // where it goes. Every listener is passive and never prevents or stops anything: the stick, a tap, the camera, a pinch and the window's page scroll
  // get the same events as without the glass. Touch by touch events (in the window the page's scroll cancels the pointer, touchmove still comes),
  // the mouse by pointer events; a second finger is a pinch, so every wipe stops.
  const rubbing = new Set();
  const rubStart = (id, x, y, target) => { if (target?.closest?.('.console')?.parentElement === win && !(shown && !room && stickArea(x, y, view.innerWidth, view.innerHeight)) && wipe(x, y)) { rubbing.add(id); rub(id, x, y); } };
  const rubEnd = id => { if (rubbing.delete(id)) rub(id, null); };
  const passive = { passive: true };
  win?.addEventListener('touchstart', event => {
    if (event.touches.length > 1) { for (const id of rubbing) rubEnd(id); return; }
    for (const t of event.changedTouches) rubStart(`t${t.identifier}`, t.clientX, t.clientY, event.target);
  }, passive);
  win?.addEventListener('touchmove', event => { for (const t of event.changedTouches) if (rubbing.has(`t${t.identifier}`)) rub(`t${t.identifier}`, t.clientX, t.clientY); }, passive);
  for (const type of ['touchend', 'touchcancel']) win?.addEventListener(type, event => { for (const t of event.changedTouches) rubEnd(`t${t.identifier}`); }, passive);
  win?.addEventListener('pointerdown', event => { if (event.pointerType === 'mouse') rubStart('m', event.clientX, event.clientY, event.target); }, passive);
  win?.addEventListener('pointermove', event => { if (event.pointerType === 'mouse' && rubbing.has('m')) rub('m', event.clientX, event.clientY); }, passive);
  for (const type of ['pointerup', 'pointercancel']) win?.addEventListener(type, event => { if (event.pointerType === 'mouse') rubEnd('m'); }, passive);
  // The page must not move under the game while exploring (§16-6): no scroll, rubber band, pull-to-refresh or pinch zoom from the eye or the stick.
  const stop = event => { if (locked && !event.target?.closest?.('.console')) event.preventDefault(); };
  for (const node of [win, layer].filter(Boolean)) for (const type of ['touchmove', 'gesturestart']) node.addEventListener(type, stop, { passive: false });
  zone.addEventListener('touchstart', stop, { passive: false }); // an edge swipe that starts on the stick is the stick's
  // A finger in the stick's area of the picture is the stick's or a tap, never the log's scroll (its touch-action stays: the window's log scrolls).
  win?.addEventListener('touchstart', event => {
    const t = event.changedTouches?.[0];
    if (shown && t && event.target?.closest?.('.console')?.parentElement === win && stickArea(t.clientX, t.clientY, view.innerWidth, view.innerHeight)) event.preventDefault();
  }, { passive: false });
  enter.addEventListener('pointerdown', () => enter.classList.add('is-pressed'));
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) enter.addEventListener(type, () => enter.classList.remove('is-pressed'));
  const through = (warpId, name) => {
    if (!shown || enterId !== null) return false;
    armed = true; arm(ENTER_ARM_MS, name); // the loading bar says where to
    const byShip = warpId === shipWarpId('air') || warpId === shipWarpId('ship');
    enterId = post1({ action: 'explore_enter', warpId }, enterFailed);
    if (enterId === null) { enterFailed(null, null); return !byShip; }
    if (byShip) shipEnter = { confirmed: false, arrived: false };
    return true;
  };
  enter.addEventListener('click', () => { if (near[0]) through(near[0].id, label.textContent); });
  const typing = target => target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? '');
  function onKey(event) {
    const p = pad();
    if (p && Object.hasOwn(DRONE_KEYS, event.code)) { // 空拍機：Space 上升、Shift 下降（放開歸零）、Esc 回到角色
      if (event.type === 'keydown' && (!shown || typing(event.target))) return;
      event.preventDefault();
      if (event.code === 'Escape') { if (event.type === 'keydown') p.home(); return; }
      if (event.type === 'keydown') lifts.add(event.code); else lifts.delete(event.code);
      p.lift((lifts.has('Space') ? 1 : 0) - (lifts.has('ShiftLeft') || lifts.has('ShiftRight') ? 1 : 0));
      return;
    }
    if (!Object.hasOwn(KEYS, event.code) || (event.type === 'keydown' && (!shown || room || typing(event.target)))) return;
    if (event.type === 'keydown') keys.add(event.code); else if (!keys.delete(event.code)) return;
    event.preventDefault();
    const led = pointer === null && !p ? leadKeys() : undefined;
    if (led !== undefined) steer(led); else if (pointer === null && !fly(p)) steer(keysDir(keys, camera()));
    beat();
  }
  // 空拍機開／關（odin-hunt-stage.mjs 發的 odin-drone）：進入卡與按著的方向重新判一次；關掉時升降歸零、按著的搖桿回去走路。
  function droneChanged() { lifts.clear(); if (piloted()) release(); else if (pad()) fly(); else if (pointer !== null || keys.size) steer(held()); render(); }
  doc.addEventListener('odin-drone', droneChanged);
  view.addEventListener(STICK_FOLLOW, followChanged);
  const letGo = () => { keys.clear(); release(); lookEnd(false); };
  const hidden = () => { if (doc.visibilityState === 'hidden') letGo(); };
  doc.addEventListener('keydown', onKey); doc.addEventListener('keyup', onKey);
  view.addEventListener('resize', fit);
  view.addEventListener('blur', letGo); view.addEventListener('pagehide', letGo); doc.addEventListener('visibilitychange', hidden);
  eyeChanged();

  return {
    // Native's explore field (null / absent: not allowed). near rows: {id, dst, d}, nearest first.
    update(explore) {
      allowed = explore?.allowed === true;
      near = allowed && Array.isArray(explore.near) ? explore.near.filter(row => Number.isSafeInteger(row?.id) && row.id > 0 && typeof row.dst === 'string') : [];
      walkTo = Array.isArray(explore?.to) && explore.to.length === 2 && explore.to.every(n => Number.isSafeInteger(n) && n >= 0) ? explore.to : null;
      render();
    },
    // Legacy's stage started (true) or finished (false) loading another map: the stick goes, as upstream's removeComponents (the held walk
    // ends, Native's body stops), and comes back with JoystickUI.append in onLoad (MapEngine.js:719); the next push walks the new map's hero.
    // The chatroom field: in a room the stick is locked (no walk is sent) and the enter card goes; leaving gives both back.
    room(on, text = '') {
      const next = on === true;
      roomNote.textContent = text;
      if (next === room) { render(); return; }
      room = next;
      // Sitting down ended Native's walk (chat_createpcchat / chat_joinchat unit_stop_walking): drop what was held, send nothing.
      if (room) { keys.clear(); unlead(); want = null; sent = null; view.clearTimeout(timer); view.clearTimeout(keepTimer); timer = keepTimer = null; if (pointer !== null) release(); beat(); }
      render();
    },
    go(x, y) { if (pad() || !shown || pointer !== null || keys.size) return false; tapId = post1({ action: 'explore_move', x, y }, tapFailed); return tapId !== null; }, // 走到這一格：同玩家點那一格地（劇情：先走到那個人旁邊）
    // G8L-211 飛空艇（odin-ship-desk.mjs）：登艇、下艇走同一個 enter；角色自己走幾步走同一個 tap。shown：眼睛全開、可以探索；idle：玩家沒在推搖桿，角色也沒在走
    through, shown: () => shown, idle: () => shown && !room && pointer === null && keys.size === 0 && want === null && walkTo === null && !pad(),
    walk(x, y) { if (!shown || room || pad()) return false; return post1({ action: 'explore_move', x, y }, () => {}) !== null; }, // 自己走的那幾步走不成就算了，不出提示
    mapLoading(on) {
      const finished = loading && on !== true;
      loading = on === true;
      if (loading) walkUntil = 0;
      if (finished && shipEnter) {
        shipEnter.arrived = true;
        settleShipEnter();
      }
      render();
    },
    diagnostics: () => ({ full, allowed, loading, shown, room, locked, want, sent, near: near.length, pointer, enterId, armed, walkUntil, looker, turning, pincher }),
    destroy() {
      observer?.disconnect(); unsubscribe?.();
      doc.removeEventListener('keydown', onKey); doc.removeEventListener('keyup', onKey); doc.removeEventListener('odin-drone', droneChanged);
      view.removeEventListener(STICK_FOLLOW, followChanged); view.removeEventListener('blur', letGo); view.removeEventListener('pagehide', letGo); doc.removeEventListener('visibilitychange', hidden);
      for (const type of ['pointerup', 'pointercancel']) doc.removeEventListener(type, docUp);
      for (const id of rubbing) rubEnd(id); // the glass lets go of every wiping finger
      full = false; render(); navShow(true); view.removeEventListener('resize', fit); view.clearTimeout(timer); view.clearTimeout(keepTimer); layer.remove(); trace.remove();
    },
  };
}
