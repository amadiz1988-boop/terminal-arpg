// G8L-211 沉浸模式 包 1 (DESIGN-CINEMA v3 §3, §9.1): what the director's beats look like on Legacy's screen, wired to Legacy's own pieces
// (odin-rbl-stage.mjs installs it once, next to the director): the overlay (odin-film.mjs) drawn after each Legacy frame, the sky dome
// (odin-sky.mjs) at Legacy's Sky.render, Legacy's damage numbers scaled down in a close view, the depth of field (odin-dof.mjs) on Legacy's
// post-process chain, Legacy's lens (vFov) per shot. Nothing here runs while 沉浸模式 is off but the wrappers' one test of director().on().
import Renderer from './vendor/rbl/Renderer/Renderer.js';
import Session from './vendor/rbl/Engine/SessionStorage.js';
import EntityManager from './vendor/rbl/Renderer/EntityManager.js';
import Camera from './vendor/rbl/Renderer/Camera.js';
import Mouse from './vendor/rbl/__stubs__/Controls/MouseEventHandler.js';
import GraphicsSettings from './vendor/rbl/Preferences/Graphics.js';
import PostProcess from './vendor/rbl/Renderer/Effects/PostProcess.js';
import { createShaderProgram } from './vendor/rbl/Utils/WebGL.js';
import Damage from './vendor/rbl/Renderer/Effects/Damage.js';
import DB from './vendor/rbl/DB/DBManager.js';
import WeaponType from './vendor/rbl/DB/Items/WeaponType.js';
import Sky from './vendor/rbl/Renderer/Effects/Sky.js';
import SpriteRenderer from './vendor/rbl/Renderer/SpriteRenderer.js';
import VerticalFlip from './vendor/rbl/Renderer/Effects/Shaders/VerticalFlip.js';
import Blind from './vendor/rbl/Renderer/Effects/Shaders/Blind.js';
import { createSky } from './odin-sky.mjs';
import { createFilm } from './odin-film.mjs';
import { installDof } from './odin-dof.mjs';
import { SAFE } from './odin-immersive.mjs';

// The gun's type (WeaponType.js:29-33, DBManager.js:2374-2396), the overlay's GUNS key; null: not a gun. kit: the hero's weapon as Legacy types it
// (DBManager.js:2322 getWeaponType, :2845 isBow); 包 2: a rod or a staff (WeaponType.js:21 ROD, :34 TWOHANDROD) is a caster's (magic).
const GUN_NAMES = { [WeaponType.GUN_HANDGUN]: 'handgun', [WeaponType.GUN_RIFLE]: 'rifle', [WeaponType.GUN_GATLING]: 'gatling', [WeaponType.GUN_SHOTGUN]: 'shotgun', [WeaponType.GUN_GRANADE]: 'grenade' };
const gunOf = () => GUN_NAMES[DB.getWeaponType(Session.Entity?.weapon, true)] ?? null;
export const kitOf = () => { const type = DB.getWeaponType(Session.Entity?.weapon, true); return DB.isBow(type) ? 'bow' : type >= WeaponType.GUN_HANDGUN && type <= WeaponType.GUN_GRANADE ? 'gun' : type === WeaponType.ROD || type === WeaponType.TWOHANDROD ? 'magic' : 'melee'; };
const stored = (key, fallback) => { try { return globalThis.localStorage?.getItem(key) ?? fallback; } catch { return fallback; } };
export const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

// director(): the stage's odin-immersive director. lens(fov): the stage's projection at that vFov.
// Returns the director's 包 1 lookups (spread into createImmersive), frame(tick) after each director frame, set(on), diagnostics().
export function installCinema({ director, lens }) {
  // A monster's class (Entity.job), the hero's HP (EntityLife: life.hp / life.hp_max, Entity.js:433-436), the density a player may store
  // ('odin.immersive.density' low | mid | high), Legacy's own hideEntity for a still (EntityRender.js:336), and the overlay.
  const hooks = {
    classOf: id => EntityManager.get(id)?.job ?? 0,
    hpLow: () => { const life = Session.Entity?.life; return Boolean(life && life.hp_max > 0 && life.hp >= 0 && life.hp / life.hp_max < 0.3); },
    density: () => stored('odin.immersive.density', 'mid'),
    // R22: the hidden sprite is kept by its entity, not its id: a foe gone (out) while hidden is Legacy's to reuse (its GID -1), and an id no
    // longer finds it - its hideEntity left on would hide the next monster drawn with it. Off shows every one still hidden.
    hide: (id, on) => { const entity = on ? who(id) : hidden.get(id) ?? who(id); if (!entity) return; entity.hideEntity = on; if (on) hidden.set(id, entity); else hidden.delete(id); },
    // R22 an eye's height in map units: the body's top in Legacy's own bounding rect (EntityRender.js:1108-1111, sprite px up from the feet), a
    // map unit being 175 / ySize px (SpriteRenderer.js:88-89), at 0.8 of it (Legacy's own first person: zOffset 2, Camera.js:518, for a
    // body about 2.5 high). A sprite not drawn yet (rect still at its reset, EntityRender.js:87-90): 1.4. A big monster's eye is high, a small one's low.
    eye: id => { const entity = who(id), top = entity?.boundingRect?.y1; return Number.isFinite(top) && top > 0 ? Math.min(6, Math.max(0.6, ((top * (entity.ySize ?? 5)) / 175) * 0.8)) : 1.4; },
    fx: (kind, data) => comic(kind, data),
  };
  // 包 1 the overlay (odin-film.mjs): a transparent 2D canvas over Legacy's, drawn after each Legacy frame while 沉浸模式 is on. The recoil's kick is
  // off with a stored 'odin.immersive.shake' = 'off'.
  const hidden = new Map(); // id -> the entity hidden for it
  const film = createFilm({ source: Renderer.canvas, reduced: reducedMotion, shake: () => stored('odin.immersive.shake', 'on') !== 'off' });
  const who = id => (id === Session.AID || id === 'hero' ? Session.Entity : EntityManager.get(id));
  // Where an entity is on the screen, in the canvas's pixels: Legacy's sprite placement (SpriteRenderer.vs Project: x + 0.5, -z, y + 0.5) through
  // the camera's modelView and projection (Camera.js:536-546), lift map units up the screen (a sprite is a billboard).
  const spot = [0, 0, 0, 1];
  function place(entity, lift = 1.2) {
    const p = entity?.position;
    if (!p) return null;
    const m = Camera.modelView, q = Camera.projection, [x, y, z] = [p[0] + 0.5, -p[2], p[1] + 0.5];
    for (let r = 0; r < 4; r++) spot[r] = m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r];
    spot[1] += lift;
    const cx = q[0] * spot[0] + q[4] * spot[1] + q[8] * spot[2] + q[12] * spot[3], cy = q[1] * spot[0] + q[5] * spot[1] + q[9] * spot[2] + q[13] * spot[3];
    const cw = q[3] * spot[0] + q[7] * spot[1] + q[11] * spot[2] + q[15] * spot[3];
    return cw > 0 ? [(cx / cw * 0.5 + 0.5) * Renderer.canvas.width, (0.5 - cy / cw * 0.5) * Renderer.canvas.height] : null;
  }
  const uv = (entity, lift) => { const at = place(entity, lift); return at ? [at[0] / Renderer.canvas.width, 1 - at[1] / Renderer.canvas.height] : null; };
  let snapNext = null, holdNext = 0, impactNext = 0;
  function comic(kind, data) {
    const at = (id, lift = 0.6) => place(who(id), lift), gun = gunOf();
    if (kind === 'shot') { if (gun) film.shot(gun, place(Session.Entity, 1.1), at(data.id), data.div, data.combo); }
    else if (kind === 'kill' && data.look) { // 包 2: an execution's kill as its kind looks (odin-immersive EXEC_LOOK): lines along the blow, a negative frame
      const foe = at(data.id), self = place(Session.Entity, 1), impact = data.look.includes('impact');
      const streak = data.look.includes('streak') && foe && self ? Math.atan2(foe[1] - self[1], foe[0] - self[0]) : null;
      film.hit(kind, foe, { ...data, streak, flash: !impact });
      if (impact) impactNext = 2;
    } else if (kind === 'crit' || kind === 'kill') film.hit(kind, at(data.id), data);
    else if (kind === 'bars') { const a = place(Session.Entity, 1), b = at(data.foe); film.bars(data.shape, { flip: Boolean(a && b && b[0] < a[0]) }); }
    else if (kind === 'barsOut') film.barsOut();
    else if (kind === 'shut') film.shut(data.value);
    else if (kind === 'abort') film.abort();
    else if (kind === 'splitEnd') film.splitEnd(data.burst);
    else if (kind === 'hold') holdNext = data.frames;
    else if (kind === 'snap') snapNext = data; // the still is the frame about to be drawn: taken once it is (below)
  }
  // A subject for a close still: where its face is, and how tall (px) its body is on the screen now.
  const subject = entity => { const lift = entity === Session.Entity ? 1.9 : 0.6, a = place(entity, 0), b = place(entity, lift + 0.4); return a && b ? { at: place(entity, lift), tall: Math.max(8, Math.abs(a[1] - b[1])) } : null; };
  const legacyRender = Renderer._render;
  Renderer._render = function (time) {
    try { return legacyRender.call(this, time); } finally {
      if (holdNext) { film.hold(holdNext); holdNext = 0; }
      if (impactNext) { film.impact(impactNext); impactNext = 0; }
      if (snapNext) { const { slot, last, id, slant } = snapNext, entity = who(id); snapNext = null; film.snap(slot, last, subject(entity), slant); }
      film.frame();
    }
  };
  Renderer._renderBound = undefined; // Renderer.js:347-349 binds it again from the wrapped one
  // 包 1 the sky dome (odin-sky.mjs, from p2) at the step where Legacy draws its own sky (MapRenderer.js:374 Sky.render), while 沉浸模式 is on: the
  // god view looks at the ground and is left as it was. Its haze is the map's fog colour (MapRenderer.js:610-615) where the map has one.
  const skyDome = createSky(), legacySky = Sky.render;
  Sky.render = (gl, modelView, projection, fog, tick) => {
    if (director().on()) skyDome.draw(gl, modelView, projection, tick, fog.exist ? fog.color : undefined);
    legacySky(gl, modelView, projection, fog, tick);
  };
  // 包 1 Legacy's damage numbers are world-sized sprites (Damage.js:574-653): a close view makes them cover the screen. While the director's view is
  // close they are drawn at optics().damage of their size (the size Damage.render sets, scaled in SpriteRenderer.runWithDepth's call, :785).
  const legacyDamage = Damage.render, legacyDepth = SpriteRenderer.runWithDepth;
  Damage.render = function (...args) {
    const k = director().on() ? director().optics().damage : 1;
    if (k >= 1) return legacyDamage.apply(this, args);
    SpriteRenderer.runWithDepth = function (...inner) { SpriteRenderer.size[0] *= k; SpriteRenderer.size[1] *= k; return legacyDepth.apply(this, inner); };
    try { return legacyDamage.apply(this, args); } finally { SpriteRenderer.runWithDepth = legacyDepth; }
  };
  // 包 1 depth of field (odin-dof.mjs) on Legacy's post-process chain, installed the first time 沉浸模式 is on (Legacy's context exists by then).
  // It stands down whenever a Legacy pass registered before it must be last (VerticalFlip, Blind, performance mode's Upsampling).
  let dof = null, lastFrameTick = 0, probeCard = null;
  const wantProbe = () => { try { return new URLSearchParams(globalThis.location?.search ?? '').has('odinPerf'); } catch { return false; } };
  function optics(tick) {
    const o = director().optics();
    lens(o.fov);
    if (!dof) return;
    if (lastFrameTick) dof.sample(tick - lastFrameTick, tick);
    lastFrameTick = tick;
    const probing = dof.probing(tick), d = probing ? { mode: probing, a: 'hero', b: 'hero', rack: 0, strength: 1 } : o.dof;
    const a = d.a !== null ? uv(who(d.a), 1) : null, b = d.b !== null ? uv(who(d.b), 0.6) : a;
    if (d.mode && !a) { dof.aim({ strength: 0 }); return; }
    // tilt: the sharp band through the subjects (both, when there are two); depth: focus racked from a to b.
    dof.aim({ mode: d.mode, strength: d.strength, rack: d.rack, focusA: a ?? [0.5, 0.5], focusB: b ?? a ?? [0.5, 0.5],
      focusY: !a ? 0.5 : d.mode === 1 ? (a[1] + (b ?? a)[1]) / 2 : a[1] + ((b ?? a)[1] - a[1]) * d.rack, // a depth look stood down to tilt keeps its focus
      band: d.mode === 1 && a && b ? Math.max(0.08, Math.abs(a[1] - b[1]) / 2 + 0.04) : 0.1 });
    const result = dof.result();
    if (result && !probeCard) probeCard = showProbe(result);
  }
  // The phone check's card (DESIGN-CINEMA v3 §6.1; only with ?odinPerf in the address: no report, no request): the two halves' frame times.
  function showProbe(r) {
    const card = document.createElement('div'), line = (name, part) => `${name}：中位數 ${part.medianMs} ms、超過 25 ms ${(part.slowShare * 100).toFixed(1)}%（${part.frames} 幀）`;
    card.className = 'odin-perf-card';
    Object.assign(card.style, { position: 'absolute', left: '12px', right: '12px', top: '40%', padding: '12px', background: 'rgba(0,0,0,0.78)', color: '#fff', font: '14px/1.6 sans-serif', borderRadius: '10px', zIndex: '5' });
    card.textContent = `沉浸模式手機量測\n${line('只開移軸', r.tilt)}\n${line('開依深度景深', r.depth)}\n降級等級 ${dof.level()}（點一下關閉）`;
    card.style.whiteSpace = 'pre-line';
    card.addEventListener('click', () => card.remove(), { once: true });
    Renderer.canvas.parentNode?.append(card);
    return card;
  }
  let pickWas = null, fovWas = null; // R22: what 沉浸模式 changed, kept at the way in and given back at the way out
  return {
    hooks,
    frame: tick => { if (director().on()) optics(tick); },
    set(on) {
      if (on) fovWas ??= Renderer.vFov;
      film.set(on);
      if (on) film.warm(); // 包 2: the first execution's paths taken once now (R16's 593 ms frame)
      if (on && !dof && Renderer.gl) dof = installDof({ gl: Renderer.gl, PostProcess, createProgram: createShaderProgram, standDown: () => VerticalFlip.isActive() || Blind.isActive() || GraphicsSettings.performanceMode });
      dof?.set(on); lastFrameTick = 0;
      if (on && dof && wantProbe() && !probeCard) dof.probe(Renderer.tick);
      if (!on) { for (const entity of hidden.values()) entity.hideEntity = false; hidden.clear(); lens(fovWas ?? 15); fovWas = null; probeCard?.remove(); probeCard = null; }
      // Legacy's hover pick (MapRenderer.js:418-421) is no path of the eye: a close shot's sprite over the idle cursor would reach
      // EntityManager.setOverEntity, whose onMouseOver the eye never installs: no pick while the director has the view (p2).
      if (on) { pickWas ??= Mouse.intersect; Mouse.intersect = false; } else if (pickWas !== null) { Mouse.intersect = pickWas; pickWas = null; }
    },
    // R22 第 7 點: where the hero and the foe in hand are on the screen now (canvas uv, y up; null: off the screen or none), read when asked.
    diagnostics: () => { const id = director().on() ? director().target() : null;
      return { film: film.diagnostics(), dof: dof?.diagnostics() ?? null, seen: director().on() ? { hero: uv(Session.Entity, SAFE.lift), foe: id === null ? null : uv(who(id), SAFE.lift), id, gone: id !== null && !who(id) } : null }; }, // the director's own lift (SAFE); gone: the foe left the map (dead)
  };
}
