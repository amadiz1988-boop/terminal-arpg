// G8L-211 K8: the eye's camera follows the hero, the position half of roBrowserLegacy Renderer/Camera.js:490-512 update(tick).
// Legacy: lerp = min((tick - lastTick) * 0.006, 1.0); with Preferences.smooth (Preferences/Camera.js:19, default true) the camera moves
// that share of the way to its target, otherwise it stands on it. Camera.init (:268-282, run by MapEngine.js:697-698 after every
// NPCACK_MAPMOVE, a warp within one map included, :625 onMapChange) puts it on the target at once. Zoom and angle (:514, :527-528)
// only move with the mouse, which this eye has not, so they are not here. The eye's world has no height: x and y only.
// A camera is one plain object, updated in place: no allocation per frame. Pure functions of (camera, target, tick).
// Camera.position is a gl-matrix vec3 (Camera.js:88; Vendors/gl-matrix.js:59-60 GLMAT_ARRAY_TYPE), a Float32Array: every write is rounded to float32, so x and y are too (Math.fround).
// A cell a hero stands on is a whole number, which float32 holds exactly: a hero standing still has no lag at all.
(function attachOdinEyeCamera(root) {
  'use strict';
  const RATE = 0.006; // Camera.js:491
  // The minimap's own track jumps instead of walking past 6 cells (app.js updateMinimapTrack, distance > 6): that is a warp, the only one a live
  // position shows (it has no NPCACK_MAPMOVE), so the camera takes it as Camera.init does. Project rule, not Legacy's.
  // A long frame is no warp: no walk is faster than a cell per MIN_WALK_SPEED ms (rAthena src/common/mmo.hpp:95, 20), so a jump a walk could
  // have made since the last frame stays Camera.update, as in Legacy (a 2 s frame of a walking hero: the camera lerps, it does not jump).
  const WARP = 6, STRIDE = 20;
  // x, y: where the camera stands; prevX, prevY: the hero of the frame before (follow's next target);
  // lagX, lagY: the hero less the camera (update and snap alone: the target less the camera), all in world cells.
  // A camera that is not ready has no place: it stands on the next target it is given.
  function create() { return { x: 0, y: 0, prevX: 0, prevY: 0, lagX: 0, lagY: 0, map: null, lastTick: 0, ready: false, updates: 0 }; }
  // Camera.init (:273, :280-282): on the target, lastTick now.
  function snap(cam, x, y, tick) {
    cam.x = Math.fround(x); cam.y = Math.fround(y); cam.prevX = x; cam.prevY = y; cam.lagX = x - cam.x; cam.lagY = y - cam.y; cam.lastTick = tick; cam.ready = true;
  }
  // Camera.update (:491-492, :503-511), position only.
  function update(cam, x, y, tick, smooth) {
    const lerp = Math.min((tick - cam.lastTick) * RATE, 1.0);
    cam.lastTick = tick;
    if (smooth) { cam.x = Math.fround(cam.x + (x - cam.x) * lerp); cam.y = Math.fround(cam.y + (y - cam.y) * lerp); } else { cam.x = Math.fround(x); cam.y = Math.fround(y); }
    cam.lagX = x - cam.x; cam.lagY = y - cam.y;
  }
  // One frame of the eye, (x, y) this frame's hero. A first frame, a new map or a warp (past 6 cells from the frame before, and past any walk since) is Camera.init on
  // this frame's hero (MapEngine.js:697-698 init takes the entity where it stands at onLoad); anything else is Camera.update.
  // Legacy's frame order: MapRenderer.js:326 Camera.update runs before :394 EntityManager.render, whose EntityRender.js:120 walkProcess moves
  // the entity, so frame N's camera goes toward frame N-1's hero, and frame N's hero is drawn at its lag from that camera.
  function follow(cam, map, x, y, tick, smooth = true) {
    cam.updates++;
    if (!cam.ready || map !== cam.map || Math.hypot(x - cam.prevX, y - cam.prevY) > Math.max(WARP, (tick - cam.lastTick) / STRIDE)) { cam.map = map; snap(cam, x, y, tick); return; }
    update(cam, cam.prevX, cam.prevY, tick, smooth);
    cam.prevX = x; cam.prevY = y; cam.lagX = x - cam.x; cam.lagY = y - cam.y;
  }
  // The eye closed, or sight freed what it showed (a new map, a warp): the next frame stands on its target.
  function release(cam) { cam.ready = false; cam.lagX = cam.lagY = 0; }
  root.roOdinEyeCamera = Object.freeze({ create, snap, update, follow, release, RATE, WARP, SMOOTH: true });
})(typeof globalThis === 'object' ? globalThis : this);
