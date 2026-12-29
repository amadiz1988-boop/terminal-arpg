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
import Water from './vendor/rbl/Renderer/Map/Water.js'; import Altitude from './vendor/rbl/Renderer/Map/Altitude.js'; import { borderMap, createSky, seaFog, setFarMap, setHorizon, skyChoice, skyLook, waterMask } from './odin-sky.mjs'; import { ownSky } from './odin-water.mjs'; import { createRidge, ridgeChoice } from './odin-ridge.mjs';
import { createFilm } from './odin-film.mjs';
import { installDof } from './odin-dof.mjs';

// The gun's type (WeaponType.js:29-33, DBManager.js:2374-2396), the overlay's GUNS key; null: not a gun. kit: the hero's weapon as Legacy types it
// (DBManager.js:2322 getWeaponType, :2845 isBow); 包 2: a rod or a staff (WeaponType.js:21 ROD, :34 TWOHANDROD) is a caster's (magic).
const GUN_NAMES = { [WeaponType.GUN_HANDGUN]: 'handgun', [WeaponType.GUN_RIFLE]: 'rifle', [WeaponType.GUN_GATLING]: 'gatling', [WeaponType.GUN_SHOTGUN]: 'shotgun', [WeaponType.GUN_GRANADE]: 'grenade' };
const gunOf = () => GUN_NAMES[DB.getWeaponType(Session.Entity?.weapon, true)] ?? null;
export const kitOf = () => { const type = DB.getWeaponType(Session.Entity?.weapon, true); return DB.isBow(type) ? 'bow' : type >= WeaponType.GUN_HANDGUN && type <= WeaponType.GUN_GRANADE ? 'gun' : type === WeaponType.ROD || type === WeaponType.TWOHANDROD ? 'magic' : 'melee'; };
// 海平線（odin-sky.mjs FAR）：進圖時記下長寬、水位、哪幾段邊有水（一張 64×64 的小圖）
function seaBeyond() {
  const init = Water.init, free = Water.free, render = Water.render; let mask = null;
  const bare = () => ({ mapped: Altitude.width > 0, width: Altitude.width || 1e6, height: Altitude.height || 1e6, sheet: () => null });
  Water.init = function (gl, water, ...rest) {
    const { width, height } = Altitude, { mesh, vertCount, level } = water, sea = vertCount > 0 && mesh; if (!width) setFarMap(bare()); else {
      const { edge, shore, coast } = borderMap(sea ? waterMask(mesh, vertCount, width, height) : new Uint8Array(4096)); mask ??= gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, mask); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 64, 64, 0, gl.RG, gl.UNSIGNED_BYTE, edge); gl.generateMipmap(gl.TEXTURE_2D); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); // 縮圖：圖外的水兩邊越遠越糊（odin-sky.mjs border）
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const land = { ...bare(), edge, shore, coast, mask }, box = [1e6, 1e6, -1e6, -1e6];
      if (sea) for (let v = 0; v < vertCount * 5; v += 5) { const x = mesh[v], z = mesh[v + 2]; if (x < box[0]) box[0] = x; if (z < box[1]) box[1] = z; if (x > box[2]) box[2] = x; if (z > box[3]) box[3] = z; }
      setFarMap(sea ? { ...land, level, box, sheet: Water.g8lSheet } : land);
    }
    return init.call(this, gl, water, ...rest);
  };
  Water.render = function (gl, modelView, projection, fog, ...rest) { return render.call(this, gl, modelView, projection, seaFog(fog), ...rest); };
  Water.free = function (gl, ...rest) { if (mask) gl.deleteTexture(mask); mask = null; setFarMap(bare()); return free.call(this, gl, ...rest); };
}
const stored = (key, fallback) => { try { return globalThis.localStorage?.getItem(key) ?? fallback; } catch { return fallback; } };

// director(): the stage's odin-immersive director. lens(fov): the stage's projection at that vFov.
// Returns the director's 包 1 lookups (spread into createImmersive), frame(tick) after each director frame, set(on), diagnostics().
// film: false（狩獵沉浸正式版，odin-hunt-stage.mjs）：不建舊版的漫畫疊層（odin-film.mjs 封存不呼叫），只用這裡的共用底層：天空、傷害數字縮放、景深、鏡片。
// amount(項目)：畫質平衡器（odin-balance.mjs）。layered()：景深前面有沒有別層後製（odin-dof.mjs）。
export function installCinema({ director, lens, film: filmed = true, amount = () => 1, layered = () => false, map = () => '' }) {
  // A monster's class (Entity.job), the hero's HP (EntityLife: life.hp / life.hp_max, Entity.js:433-436), the density a player may store
  // ('odin.immersive.density' low | mid | high), Legacy's own hideEntity for a still (EntityRender.js:336), and the overlay.
  const hooks = {
    classOf: id => EntityManager.get(id)?.job ?? 0,
    hpLow: () => { const life = Session.Entity?.life; return Boolean(life && life.hp_max > 0 && life.hp >= 0 && life.hp / life.hp_max < 0.3); },
    density: () => stored('odin.immersive.density', 'mid'),
    hide: (id, on, fade = 1) => { const entity = EntityManager.get(id); if (!entity) return; entity.hideEntity = on; if (entity.effectColor && (fade < 1 || entity.g211Fade)) { entity.g211Fade = fade < 1; entity.effectColor[3] = fade; } }, // fade：怪物視角退開後淡入（原廠畫圖乘的透明度，EntityRender.js:1126）；淡完還成 1
    fx: (kind, data) => comic(kind, data),
  };
  // 包 1 the overlay (odin-film.mjs): a transparent 2D canvas over Legacy's, drawn after each Legacy frame while 沉浸模式 is on. The recoil's kick is
  // off with a stored 'odin.immersive.shake' = 'off'.
  const film = filmed ? createFilm({ source: Renderer.canvas, shake: () => stored('odin.immersive.shake', 'on') !== 'off' }) : null;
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
  const legacyRender = Renderer._render; // oxlint-disable-line typescript/unbound-method -- saved original, called back with .call/.apply(this)
  if (film) Renderer._render = function (time) {
    try { return legacyRender.call(this, time); } finally {
      if (holdNext) { film.hold(holdNext); holdNext = 0; }
      if (impactNext) { film.impact(impactNext); impactNext = 0; }
      if (snapNext) { const { slot, last, id, slant } = snapNext, entity = who(id); snapNext = null; film.snap(slot, last, subject(entity), slant); }
      film.frame();
    }
  };
  if (film) Renderer._renderBound = undefined; // Renderer.js:347-349 binds it again from the wrapped one
  // 包 1 the sky dome (odin-sky.mjs, from p2) at the step where Legacy draws its own sky (MapRenderer.js:374 Sky.render), while 沉浸模式 is on: the
  // god view looks at the ground and is left as it was. Its haze is the map's fog colour (MapRenderer.js:610-615) where the map has one.
  const skyDome = createSky({ small: () => GraphicsSettings.performanceMode, amount: () => amount('clouds') }), legacySky = Sky.render, far = skyChoice() === 'new', ridge = far && ridgeChoice() === 'new' ? createRidge({ map, amount: () => amount('ridge') }) : null; if (far) seaBeyond(); // 照片天空：效能模式用 2048 版
  Sky.render = (gl, modelView, projection, fog, tick) => {
    setHorizon(!ownSky && director().on(), modelView);
    if (ownSky) /* 在水裡：odin-undersea.mjs 自己畫 */; else if (director().on() || skyLook().cave === true) { skyDome.draw(gl, modelView, projection, tick, fog.exist ? fog.color : undefined, far ? fog : null); if (director().on()) ridge?.draw(gl, modelView, projection, tick); } // 洞穴：俯瞰時中間與牆外的黑洞也透出星雲（cave-nebula）
    else { skyDome.warm(gl); ridge?.warm(gl); }
    legacySky(gl, modelView, projection, fog, tick);
  };
  // 包 1 Legacy's damage numbers are world-sized sprites (Damage.js:574-653): a close view makes them cover the screen. While the director's view is
  // close they are drawn at optics().damage of their size (the size Damage.render sets, scaled in SpriteRenderer.runWithDepth's call, :785).
  const legacyDamage = Damage.render, legacyDepth = SpriteRenderer.runWithDepth; // oxlint-disable-line typescript/unbound-method -- saved original, called back with .call/.apply(this)
  Damage.render = function (...args) {
    const k = director().on() ? director().optics().damage : 1;
    if (k >= 1) return legacyDamage.apply(this, args);
    const eye = director().optics().eye; // 每個數字照自己離鏡頭多遠縮（k 照主角的距離算；鏡頭旁邊那隻怪頭上的數字以前會蓋掉半個畫面，camera-polish 3）
    SpriteRenderer.runWithDepth = function (...inner) { const p = SpriteRenderer.position, own = eye ? Math.min(k, Math.max(0.08, Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]) / 28)) : k; SpriteRenderer.size[0] *= own; SpriteRenderer.size[1] *= own; return legacyDepth.apply(this, inner); };
    try { return legacyDamage.apply(this, args); } finally { SpriteRenderer.runWithDepth = legacyDepth; }
  };
  // 包 1 depth of field (odin-dof.mjs) on Legacy's post-process chain, installed the first time 沉浸模式 is on (Legacy's context exists by then).
  // It stands down whenever a Legacy pass registered before it must be last (VerticalFlip, Blind, performance mode's Upsampling).
  let dof = null, lastFrameTick = 0, probeCard = null, aimed = { strength: 0 };
  const install = () => { if (!dof && Renderer.gl) dof = installDof({ gl: Renderer.gl, PostProcess, layered, amount: () => amount('dof'), createProgram: createShaderProgram, standDown: () => VerticalFlip.isActive() || Blind.isActive() || GraphicsSettings.performanceMode }); return Boolean(dof); };
  const wantProbe = () => { try { return new URLSearchParams(globalThis.location?.search ?? '').has('odinPerf'); } catch { return false; } };
  function optics(tick) {
    const o = director().optics();
    lens(o.fov);
    if (!dof) return;
    if (lastFrameTick) dof.sample(tick - lastFrameTick, tick);
    lastFrameTick = tick;
    const probing = dof.probing(tick), d = probing ? { mode: probing, a: 'hero', b: 'hero', rack: 0, strength: 1 } : o.dof;
    // dist（城鎮導覽 odin-tour-director.mjs）：焦點是世界上的點，導演直接給視線深度 [焦點 A, 焦點 B]（格），不取畫面某一點的深度（FOCUS-RULES R6）。
    const a = d.a !== null && !d.dist ? uv(who(d.a), 1) : null, b = d.b !== null && !d.dist ? uv(who(d.b), 0.6) : a;
    if (d.mode && !a && !d.dist) { dof.aim(aimed = { strength: 0 }); return; }
    // tilt: the sharp band through the subjects (both, when there are two); depth: focus racked from a to b.
    // dir（對焦鐵律 12/09，odin-dof #821）：導演逐鏡明寫 'far'（只糊近）或 'near'（只糊遠）；沒寫的（舊版）照 odin-dof 的預設 near。range：從清楚過渡到最糊的距離。
    aimed = { mode: d.mode, dist: d.dist ?? [0, 0], tilt: d.tilt !== false, strength: d.strength, rack: d.rack, dir: d.dir ?? 'near', range: d.range ?? 0.16, focusA: a ?? [0.5, 0.5], focusB: b ?? a ?? [0.5, 0.5],
      focusY: !a ? 0.5 : d.mode === 1 ? (a[1] + (b ?? a)[1]) / 2 : a[1] + ((b ?? a)[1] - a[1]) * d.rack, // a depth look stood down to tilt keeps its focus
      band: d.mode === 1 && a && b ? Math.max(0.08, Math.abs(a[1] - b[1]) / 2 + 0.04) : 0.1 };
    dof.aim(aimed);
    const result = dof.result();
    if (result && !probeCard) probeCard = showProbe(result);
  }
  // The phone check's card (DESIGN-CINEMA v3 §6.1; only with ?odinPerf in the address: no report, no request): the two halves' frame times.
  function showProbe(r) {
    const card = document.createElement('div'), line = (name, part) => `${name}：中位數 ${part.medianMs} ms、超過 25 ms ${(part.slowShare * 100).toFixed(1)}%（${part.frames} 幀）`;
    card.className = 'odin-perf-card';
    Object.assign(card.style, { position: 'absolute', left: '12px', right: '12px', top: '40%', padding: '12px', background: 'rgba(0,0,0,0.78)', color: '#fff', font: '14px/1.6 sans-serif', borderRadius: '10px', zIndex: '5' });
    card.textContent = `沉浸模式手機量測\n${line('只開移軸', r.tilt)}\n${line('開依深度景深', r.depth)}\n（點一下關閉）`;
    card.style.whiteSpace = 'pre-line';
    card.addEventListener('click', () => card.remove(), { once: true });
    Renderer.canvas.parentNode?.append(card);
    return card;
  }
  let pickWas = null;
  return {
    hooks,
    frame: tick => { if (director().on()) optics(tick); else skyDome.rest(tick); },
    // G8L-211 iphone-hang 17:15（一按沉浸就卡死，按下時同步編譯約 0.2 s）：全螢幕穩定後的閒置時段先裝好景深、編好它的兩支程式，並馬上說「關」
    // （不掛深度貼圖、不建模糊緩衝，odin-dof set(false)）；按下時只剩掛深度。沒先暖過的照舊在按下時裝。
    warm() { if (!dof && install()) dof.set(false); },
    ridge, warmSky: gl => { skyDome.start(gl); ridge?.start(gl); }, // 天空更早：全螢幕一開就能抬頭，洞穴一進去就有天空
    contextRestored() { dof?.contextRestored(); skyDome.contextRestored(); ridge?.contextRestored(); }, // 換了新的 WebGL 環境（odin-rbl-context.mjs parts）
    set(on) {
      film?.set(on);
      if (on) film?.warm(); // 包 2: the first execution's paths taken once now (R16's 593 ms frame)
      if (on) install();
      dof?.set(on); lastFrameTick = 0;
      if (on && dof && wantProbe() && !probeCard) dof.probe(Renderer.tick);
      if (!on) {
        skyDome.cancelUpload();
        lens(15); probeCard?.remove(); probeCard = null;
      }
      // Legacy's hover pick (MapRenderer.js:418-421) is no path of the eye: a close shot's sprite over the idle cursor would reach
      // EntityManager.setOverEntity, whose onMouseOver the eye never installs: no pick while the director has the view (p2).
      if (on) { pickWas ??= Mouse.intersect; Mouse.intersect = false; } else if (pickWas !== null) { Mouse.intersect = pickWas; pickWas = null; }
    },
    diagnostics: () => ({ film: film?.diagnostics() ?? null, dof: dof?.diagnostics() ?? null, aim: aimed }),
  };
}
