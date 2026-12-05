// G8L-211 town explore W1+W2 (g211-town-explore DESIGN §2, §3, §7, §16): the player's own walk in a town while the Odin eye is fully open.
// Native decides everything (#318): it pushes explore {allowed, dir, near[<=3]} and walks the body itself; this page only shows a stick and an
// "enter" card, and sends a command when the direction changes (explore_move), every 5 s while held (keepalive), on release, and on enter.
// Upstream: Legacy UI/Components/JoystickUI/JoystickCharacterControl.js:24-45 (screen x, -y turned by -Camera.direction * 45 deg, JoystickAxisInput.js:29)
// and JoystickPollingLoop.js:13 (a 100 ms resend); Native holds the direction and re-walks on that beat, so the page sends changes only (DESIGN §1).
// Touch drags follow the project's own setPointerCapture drags (kafra-surface.mjs:36, lobby-eye.mjs:39); Legacy has no touch stick (Gamepad API only).
import { commandOutcome } from './command-outcome.mjs';
import { commandPath, requestCommandJson } from './command-post.mjs';
import { stateFetch } from './state-write.mjs';

export const DEAD_ZONE = 8, TRAVEL = 38; // px from the ring's centre (DESIGN §2; 12/05 user: the knob goes 38 px at most)
// Native admits 8 explore commands per character per second (persistent_agent_explore.hpp kRatePerSecond): one per 125 ms at most.
export const SEND_GAP_MS = 125, KEEPALIVE_MS = 5000; // Native ends a held walk after 10 s without one (kKeepaliveMs)
export const ENTER_ARM_MS = 20000; // the map change an enter asked for shows Legacy's loading screen if it comes within this
const RATE_LIMITED = 'EXPLORE_RATE_LIMITED';
const QUIET = new Set([RATE_LIMITED, 'EXPLORE_EYE_CLOSED', 'EXPLORE_WARP_UNKNOWN']); // DESIGN §4.4: the page's own state, not shown
const ACTIONS = new Set(['explore_move', 'explore_enter']);
const KEYS = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
const HINT_KEY = 'ghost-island.explore-hint.v1';

// A screen offset (y down) as rAthena's direction (path.hpp:16-27: 0 north, 1 north-west ... 6 east, 7 north-east), turned by Legacy's camera.
// null inside the dead zone. Legacy turns the map vector (x, -y) by -Camera.direction * 45 deg; in direction steps that is minus the camera's.
export function stickDir(dx, dy, camera = 0) {
  if (!(Math.hypot(dx, dy) > DEAD_ZONE)) return null;
  const screen = Math.round(Math.atan2(-dx, -dy) / (Math.PI / 4));
  return (((screen - (camera | 0)) % 8) + 8) % 8;
}
// WASD / arrows held: the sum of their vectors (two keys = a diagonal), null when none or they cancel out.
export function keysDir(codes, camera = 0) {
  let x = 0, y = 0;
  for (const code of codes) { const v = KEYS[code]; if (v) { x += v[0]; y += v[1]; } }
  return stickDir(x * 100, y * 100, camera);
}

const defaultPost = (charId, body) => requestCommandJson(stateFetch, commandPath(charId), { method: 'POST', charId,
  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// The stick stays in the bottom-left corner (12/05 user): only a press inside its ring steers; a thin white ring and knob, no glass, no fill.
const MARKUP = `<div class="odin-explore-zone"><div class="odin-explore-stick is-rest"><div class="odin-explore-knob"></div></div><div class="odin-explore-hint" hidden>按住拖動移動</div></div>
<button type="button" class="odin-explore-enter" hidden><span class="odin-explore-shadow"></span><span class="odin-explore-slab">
<span class="odin-explore-edge r"></span><span class="odin-explore-edge b"></span><span class="odin-explore-face"></span>
<span class="odin-explore-text"><span class="odin-explore-blk"><span class="odin-explore-t1">ENTER · 進入</span><span class="odin-explore-t2"></span></span></span></span></button>`;

// win: the eye's window (odin-eye.js mount: class odin-eye-full and data-odin-eye="open" while fully open). charId / viewerToken: the page's.
// mapName(code): the page's map display name. camera(): Legacy's Camera.direction (0 when the stage is absent). predict(dir): the stage walks the
// hero at once (odin-explore-predict.mjs; null = released). arm(ms): the stage shows
// Legacy's loading screen for a map change within ms (0 disarms). notify(code): a refusal the player should read. commands: StateDelta.commands.
export function createOdinExplore({ doc = globalThis.document, win, charId, viewerToken, mapName = code => code, camera = () => 0, arm = () => {}, predict = () => {},
  notify = () => {}, commands = null, post = defaultPost, storage = null, now = () => performance.now() }) {
  const view = doc.defaultView;
  const layer = doc.createElement('div');
  layer.className = 'odin-explore'; layer.hidden = true; layer.innerHTML = MARKUP;
  doc.body.append(layer);
  const $ = selector => layer.querySelector(selector);
  const zone = $('.odin-explore-zone'), stick = $('.odin-explore-stick'), knob = $('.odin-explore-knob'), hint = $('.odin-explore-hint');
  const enter = $('.odin-explore-enter'), label = $('.odin-explore-t2');
  // loading: Legacy's stage loads another map (mapLoading); upstream has no stick then (MapRenderer.js:153 removeComponents, JoystickUI.js:28-30).
  let full = false, allowed = false, loading = false, near = [], shown = false, locked = false, scrollY = 0;
  // want: the direction the player holds (null = released). sent: what Native was last told (undefined = unknown, send again).
  let want = null, sent = null, lastAt = -Infinity, timer = null, keepTimer = null, latestId = null, enterId = null, armed = false;
  let pointer = null, origin = null;
  const keys = new Set();

  function post1(body, failed) {
    const cid = charId(), token = viewerToken();
    if (!(cid > 0) || !token) return null;
    const id = globalThis.crypto.randomUUID();
    post(cid, { ...body, commandId: id, viewerToken: token, expectedRevision: 0 }).catch(error => failed(id, error?.code));
    return id;
  }
  function send(dir) {
    lastAt = now(); sent = dir;
    latestId = post1(dir === null ? { action: 'explore_move' } : { action: 'explore_move', dir }, moveFailed);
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
  function steer(dir) {
    if (dir !== null && armed) { armed = false; enterId = null; arm(0); } // pushing the stick on the way to a warp cancels the enter (DESIGN §7)
    if (dir === want) return;
    want = dir;
    predict(dir);
    request();
  }
  function moveFailed(id, code) {
    if (id !== latestId) return;
    sent = undefined;
    if (code === RATE_LIMITED) request(); else if (code && !QUIET.has(code)) notify(code);
  }
  function enterFailed(id, code) {
    if (id !== enterId) return;
    enterId = null; armed = false; arm(0);
    if (code && !QUIET.has(code)) notify(code);
  }
  const unsubscribe = commands?.subscribe?.(command => {
    if (!ACTIONS.has(command?.action)) return;
    const outcome = commandOutcome(command);
    if (outcome === 'PENDING' || outcome === 'UNCERTAIN' || outcome === 'CONFIRMED') return;
    (command.action === 'explore_enter' ? enterFailed : moveFailed)(command.commandId, command.reasonCode);
  }) ?? null;

  function knobAt(x, y) { knob.style.transform = x || y ? `translate(${x}px, ${y}px)` : ''; }
  function release() {
    if (pointer !== null && zone.hasPointerCapture?.(pointer)) zone.releasePointerCapture(pointer);
    pointer = null; origin = null;
    stick.classList.remove('is-active'); stick.classList.add('is-rest'); knobAt(0, 0);
    steer(keys.size ? keysDir(keys, camera()) : null);
  }
  function lock(on) {
    if (on === locked) return;
    locked = on;
    const root = doc.documentElement;
    if (on) { scrollY = view.scrollY; root.classList.add('odin-explore-lock'); doc.body.style.top = `${-scrollY}px`; return; }
    root.classList.remove('odin-explore-lock'); doc.body.style.top = ''; view.scrollTo?.(0, scrollY);
  }
  function render() {
    const show = full && allowed && !loading;
    lock(full && allowed); // the page stays still under a loading map too
    if (show !== shown) {
      shown = show;
      layer.hidden = !show;
      if (!show && !allowed) { // Native has ended the walk itself: nothing to stop, nothing to keep alive, no map change to wait for
        want = null; sent = null; predict(null); view.clearTimeout(timer); view.clearTimeout(keepTimer); timer = keepTimer = null;
        if (armed) { armed = false; enterId = null; arm(0); }
      }
      if (!show) { keys.clear(); release(); } else if (!storage?.getItem?.(HINT_KEY)) { hint.hidden = false; try { storage?.setItem?.(HINT_KEY, '1'); } catch { /* private mode */ } }
    }
    const offer = show ? near[0] : null;
    enter.hidden = !offer;
    if (offer) label.textContent = mapName(offer.dst) ?? offer.dst;
  }
  function eyeChanged() {
    full = win?.classList.contains('odin-eye-full') === true && win.dataset.odinEye === 'open';
    render();
  }
  const observer = win ? new view.MutationObserver(eyeChanged) : null;
  observer?.observe(win, { attributes: true, attributeFilter: ['class', 'data-odin-eye'] });

  zone.addEventListener('pointerdown', event => {
    if (!shown || pointer !== null) return; // the first finger owns the stick until it lifts
    const box = zone.getBoundingClientRect(), centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    if (Math.hypot(event.clientX - centre.x, event.clientY - centre.y) > box.width / 2) return; // the ring only, not its square's corners
    event.preventDefault(); event.stopPropagation();
    pointer = event.pointerId;
    zone.setPointerCapture?.(pointer);
    hint.hidden = true;
    origin = centre;
    stick.classList.remove('is-rest'); stick.classList.add('is-active');
    move(event);
  });
  function move(event) {
    if (event.pointerId !== pointer) return;
    event.preventDefault();
    const dx = event.clientX - origin.x, dy = event.clientY - origin.y, k = Math.min(1, TRAVEL / (Math.hypot(dx, dy) || 1));
    knobAt(dx * k, dy * k);
    steer(stickDir(dx, dy, camera()));
  }
  zone.addEventListener('pointermove', move);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) zone.addEventListener(type, event => { if (event.pointerId === pointer) release(); });
  // The page must not move under the game while exploring (§16-6): no scroll, rubber band, pull-to-refresh or pinch zoom from the eye or the stick.
  const stop = event => { if (locked && !event.target?.closest?.('.console')) event.preventDefault(); };
  for (const node of [win, layer].filter(Boolean)) for (const type of ['touchmove', 'gesturestart']) node.addEventListener(type, stop, { passive: false });
  zone.addEventListener('touchstart', stop, { passive: false }); // an edge swipe that starts on the stick is the stick's
  enter.addEventListener('pointerdown', () => enter.classList.add('is-pressed'));
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) enter.addEventListener(type, () => enter.classList.remove('is-pressed'));
  enter.addEventListener('click', () => {
    const offer = near[0];
    if (!shown || !offer || enterId !== null) return;
    armed = true; arm(ENTER_ARM_MS, label.textContent); // the loading bar says where to
    enterId = post1({ action: 'explore_enter', warpId: offer.id }, enterFailed);
    if (enterId === null) enterFailed(null, null);
  });
  const typing = target => target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? '');
  function onKey(event) {
    if (!Object.hasOwn(KEYS, event.code) || (event.type === 'keydown' && (!shown || typing(event.target)))) return;
    if (event.type === 'keydown') keys.add(event.code); else if (!keys.delete(event.code)) return;
    event.preventDefault();
    if (pointer === null) steer(keysDir(keys, camera()));
  }
  const letGo = () => { keys.clear(); release(); };
  const hidden = () => { if (doc.visibilityState === 'hidden') letGo(); };
  doc.addEventListener('keydown', onKey); doc.addEventListener('keyup', onKey);
  view.addEventListener('blur', letGo); doc.addEventListener('visibilitychange', hidden);
  eyeChanged();

  return {
    // Native's explore field (null / absent: not allowed). near rows: {id, dst, d}, nearest first.
    update(explore) {
      allowed = explore?.allowed === true;
      near = allowed && Array.isArray(explore.near) ? explore.near.filter(row => Number.isSafeInteger(row?.id) && row.id > 0 && typeof row.dst === 'string') : [];
      render();
    },
    // Legacy's stage started (true) or finished (false) loading another map: the stick goes, as upstream's removeComponents (the held walk
    // ends, Native's body stops), and comes back with JoystickUI.append in onLoad (MapEngine.js:719); the next push walks the new map's hero.
    mapLoading(on) { loading = on === true; render(); },
    diagnostics: () => ({ full, allowed, loading, shown, locked, want, sent, near: near.length, pointer, enterId, armed }),
    destroy() {
      observer?.disconnect(); unsubscribe?.();
      doc.removeEventListener('keydown', onKey); doc.removeEventListener('keyup', onKey);
      view.removeEventListener('blur', letGo); doc.removeEventListener('visibilitychange', hidden);
      full = false; render(); view.clearTimeout(timer); view.clearTimeout(keepTimer); layer.remove();
    },
  };
}
