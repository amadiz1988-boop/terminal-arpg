// G8L-211 TW damage numbers (user 12/16): a hit on a TalesWeaver monster shows TalesWeaver's own number, critical burst, miss and block, in its
// classic style (damage_style 0, the default); every other number stays Legacy's (Renderer/Effects/Damage.js). The vendor file is not touched:
// Damage.add / render / free are wrapped from outside, as odin-cinema-stage.mjs:103 and odin-glass.mjs:204 wrap Damage.render.
// Sources (TalesWeaver Godot client, read-only PCK, E:/codex-task-data/g211-tw-extract/index.tsv):
//   Config/damage/catalog.json style 0 = Resources_D2a/82249.d2a pattern 2, mode 1, digitSpacing 14 (font 0 -> style 0, font_catalog.json).
//   Scripts/game_ui_scripts/damage_native.gd sample (:155-168) -> DIGIT_FRAMES; root_position (:189-200) -> rootPosition.
//   Scripts/game_ui_scripts/damage_preview.gd:81,103,111: mode 1 lives min(826, durationMs) ms, digits left-aligned at index * digitSpacing.
//   Scripts/world_scripts/world_damage.gd:80-100 classic (damage_style 0): every hit of one packet starts together (delay 0), at most 6 per
//   target and packet (:94), only the first critical hit gets the burst (:95); origin = the foot (:151-152), radius 40-80, lift 80-180 (:152).
//   Scripts/world_scripts/combat_popups.gd: critical burst 210 ms (:152, :168-170), at most 64 at once (:72); miss / block rise 100 px/s and
//   fade over 1 s (:154, :182-187), 100 ms apart on one entity (:14-19), at most 20 on one entity (:63).
// Which numbers are TW's is decided by the packet's target (pkt.targetGID / targetID) being a TW monster, the same rule for normal attacks
// (NOTIFY_ACT*), skills and the normal-attack splash (NOTIFY_SKILL, skill 0): Legacy puts a miss on the attacker (Engine/MapEngine/Entity.js:716),
// as TalesWeaver does (world_damage.gd:87 queue_miss(attacker)), so the entity Damage.add gets alone cannot tell. A TW monster hitting the
// player is the player's number: Legacy's. Types TalesWeaver has no classic counterpart for (combo total, heal, SP) stay Legacy's.
// The atlas is one small PNG (tools: E:/codex-task-data/g211-tw-damage-num/tools/build_atlas.py, record docs/project-control/odin-tw-damage-v1-
// private-assets.json), asked only when a TW monster first enters the scene; until it is decoded every number is Legacy's.

// The one switch: false = every number is Legacy's again, nothing is asked.
export const TW_DAMAGE_ON = true;

export const TW_DAMAGE_SHA256 = '9136268344f397dd01c96c551c3addbb41491d555b0b62096369d5b8f839d7df';
export const TW_DAMAGE_URL = `/ro/client/damage/tw-damage.png?v=${TW_DAMAGE_SHA256.slice(0, 12)}`;
// Atlas rectangles [x, y, w, h]: d0-d9 = Resources_Tex/11364.dtx sprites 0-9 (the only sprite 82249 pattern 2 draws per digit),
// critical / miss / block = Config/combat/popups.json paths.
export const TW_RECTS = Object.freeze({ d0: [0, 0, 13, 17], d1: [14, 0, 9, 17], d2: [24, 0, 13, 17], d3: [38, 0, 13, 17], d4: [52, 0, 13, 17],
  d5: [66, 0, 13, 17], d6: [80, 0, 13, 17], d7: [94, 0, 12, 17], d8: [107, 0, 13, 17], d9: [121, 0, 13, 17], critical: [135, 0, 98, 81],
  miss: [234, 0, 46, 20], block: [281, 0, 58, 20] });
// Per digit, ticks 0-10 (33 ms each) of sample(): [x, y, w, h] from the root; tick 10 holds to the end (frame hold 18), alpha 1 throughout.
const A = [[-8, -28, 18, 28], [-11, -45, 23, 45], [-12, -55, 26, 55], [-12, -58, 26, 58], [-12, -56, 26, 56], [-11, -50, 24, 50], [-10, -43, 21, 43],
  [-8, -35, 17, 35], [-7, -26, 15, 26], [-6, -22, 13, 22], [-6, -19, 12, 19]];
const ONE = [[-5, -28, 12, 28], [-7, -45, 16, 45], [-8, -55, 17, 55], [-8, -58, 18, 58], [-8, -56, 18, 56], [-7, -50, 16, 50], [-6, -43, 14, 43],
  [-5, -35, 12, 35], [-4, -26, 10, 26], [-4, -22, 10, 22], [-4, -19, 8, 19]];
const SEVEN = A.map(([x, y, w, h]) => [x, y, w - 1, h]);
export const DIGIT_FRAMES = Object.freeze([A, ONE, A, A, A, A, A, SEVEN, A, A]);
export const DIGIT_SPACING = 14, DIGIT_MS = 826, TICK_MS = 33, PER_PACKET = 6;
export const CRIT_MS = 210, CRIT_CAP = 64, MISS_MS = 1000, MISS_GAP = 100, MISS_CAP = 20, MISS_RISE = 100;
// world_damage.gd:65 / combat_popups.gd:59: the height TalesWeaver takes for an actor without a measured sprite.
export const TW_HEIGHT = 100;
// A failed atlas request (404, offline) is asked again only by a later TW monster, at least RETRY_MS later, at most ASK_CAP times a page (CONNECTION rule 10).
export const ASK_CAP = 3, RETRY_MS = 30000;
// Legacy DB.isMonster (DBManager.js:1180) monster ranges the TW monster ids use: scripts/lib/odin-rbl-tw.mjs TW_MOB_RANGES (from batch 2 on, 20021+)
const TW_MOB_RANGES = [[1001, 3999], [20021, 20833], [20852, 22300]];

// The TW monster ids among the scope's npc rows (scope.json tables.npc = readTwNpcs + readTwMobs, scripts/generate-odin-rbl-assets.mjs): the
// rows in the monster range are readTwMobs' own, so the list grows with the generator's table and is never written here.
export function twMobIds(npcRows) {
  const ids = new Set();
  for (const id of Object.keys(npcRows ?? {})) if (TW_MOB_RANGES.some(([lo, hi]) => Number(id) >= lo && Number(id) <= hi)) ids.add(Number(id));
  return ids;
}

const f32 = Math.fround;
// damage_native.gd root_position, mode 1 (classic), stack 0: out to the side and down, [x, y] in screen px from the origin.
export function rootPosition(ms, height, radius, lift) {
  const t = f32(f32(ms / 33) / 25), q = 1 - t;
  const z0 = Math.trunc(Math.min(height, 400) / 2);
  const x = Math.trunc(f32(2 * q * t * radius + t * t * 2 * radius));
  const z = Math.trunc(f32(q * q * z0 + 2 * q * t * (z0 + lift)));
  return [Math.trunc(x * 0.5), Math.trunc(-x * 0.25) - z];
}

// combat_popups.gd _draw critical: [scaleX, scaleY, alpha] at t seconds.
export function criticalPose(t) {
  const lerp = (a, b, w) => a + (b - a) * w;
  const x = t < 0.08 ? lerp(1, 1.5, t / 0.08) : t < 0.16 ? lerp(1.5, 0.2, (t - 0.08) / 0.08) : 0.2;
  const fade = Math.min(1, Math.max(0, (t - 0.16) / 0.05));
  return [x, 1 + fade, 1 - fade];
}

// Legacy: Damage, SpriteRenderer, EntityManager, Sound (Audio/SoundManager), DB (weapon hit sound). isTw(entity): a TW monster.
// load(): Promise of { name: drawable } for TW_RECTS (the page's fetch + createImageBitmap); upload(gl, drawable): a texture.
export function installTwDamage({ Damage, SpriteRenderer, EntityManager, Sound, DB, isTw, load, upload, enabled = () => TW_DAMAGE_ON, rand = Math.random, now = () => Date.now() }) {
  const T = Damage.TYPE, list = [], frame = { type: 1 }, color = new Float32Array(4);
  let lastMiss = new WeakMap(); // G8L-211 leak-guard: keyed by the entity; a Map held every missed / blocked monster (and its 5 canvases) until the map changed
  let ctx = null, images = null, asked = false, textures = null, texGl = null, failedAt = -Infinity;
  const stats = { tw: 0, legacy: 0, dropped: 0, asked: 0 };
  const want = () => {
    if (asked || !enabled() || stats.asked >= ASK_CAP || now() - failedAt < RETRY_MS) return;
    asked = true; stats.asked++;
    load().then(got => { images = got; }, () => { asked = false; failedAt = now(); });
  };
  const add = Damage.add, render = Damage.render, free = Damage.free; // oxlint-disable-line typescript/unbound-method -- saved originals, called with .apply(this)
  const entityAdd = EntityManager.add;
  EntityManager.add = function (entity, ...rest) { if (!asked && isTw(entity)) want(); return entityAdd.call(this, entity, ...rest); };

  Damage.add = function (damage, entity, tick, weapon, type) {
    if (!ctx?.tw || !images || !entity || !(damage >= 0)) { stats.legacy++; return add.apply(this, arguments); } // eslint-disable-line prefer-rest-params
    const kind = type || (damage ? T.DAMAGE : T.MISS);
    if (kind & (T.COMBO | T.COMBO_B | T.HEAL | T.SP | T.LUCKY)) { stats.legacy++; return add.apply(this, arguments); } // eslint-disable-line prefer-rest-params
    stats.tw++;
    if (!Math.floor(damage)) { // a miss (Damage.js:424), a block when the target guarded (Entity.js:706)
      if (list.filter(r => r.entity === entity && r.key).length >= MISS_CAP) { stats.dropped++; return undefined; }
      const start = Math.max(tick, (lastMiss.get(entity) ?? -Infinity) + MISS_GAP);
      lastMiss.set(entity, start);
      list.push({ entity, start, key: ctx.guard ? 'block' : 'miss' });
      return undefined;
    }
    if (ctx.hits >= PER_PACKET) { stats.dropped++; return undefined; }
    ctx.hits++;
    ctx.start ??= tick;
    const sound = entity.objecttype === entity.constructor.TYPE_PC ? null : (weapon || weapon === 0 ? DB.getWeaponHitSound(weapon) : null); // Damage.js:481-492
    list.push({ entity, start: ctx.start, digits: String(Math.floor(damage)), radius: 40 + Math.floor(rand() * 41), lift: 80 + Math.floor(rand() * 101), sound });
    if (kind & T.CRIT && !ctx.crit) {
      ctx.crit = true;
      if (list.filter(r => r.crit).length < CRIT_CAP) list.push({ entity, start: ctx.start, crit: true });
    }
    return undefined;
  };

  Damage.free = function (...args) { list.length = 0; lastMiss = new WeakMap(); return free.apply(this, args); };

  function draw(gl, modelView, projection, fog, tick) {
    if (texGl !== gl) { textures = Object.fromEntries(Object.entries(images).map(([name, image]) => [name, upload(gl, image)])); texGl = gl; }
    SpriteRenderer.bind3DContext(gl, modelView, projection, fog);
    SpriteRenderer.shadow = 1.0; SpriteRenderer.angle = 0; SpriteRenderer.image.palette = null; SpriteRenderer.sprite = frame;
    let depth = 0;
    const quad = (entity, name, x, y, w, h, alpha) => {
      const p = entity.position;
      SpriteRenderer.position[0] = p[0]; SpriteRenderer.position[1] = p[1]; SpriteRenderer.position[2] = p[2];
      SpriteRenderer.size[0] = w; SpriteRenderer.size[1] = h;
      color[0] = 1; color[1] = 1; color[2] = 1; color[3] = alpha;
      SpriteRenderer.color.set(color);
      SpriteRenderer.image.texture = textures[name];
      SpriteRenderer.depth = depth++;
      SpriteRenderer.runWithDepth(false, false, true, () => {
        // A close view scales the size it is handed (odin-cinema-stage.mjs:106); the quad's place from the foot scales with it.
        const k = w ? SpriteRenderer.size[0] / w : 1;
        SpriteRenderer.offset[0] = (x + w / 2) * k; SpriteRenderer.offset[1] = (y + h / 2) * k;
        SpriteRenderer.render();
      });
    };
    for (let i = 0; i < list.length; i++) {
      const r = list[i], ms = tick - r.start;
      if (ms < 0) continue;
      const life = r.crit ? CRIT_MS : r.key ? MISS_MS : DIGIT_MS;
      if (ms >= life) { list.splice(i--, 1); continue; }
      if (r.crit) {
        const [sx, sy, alpha] = criticalPose(ms / 1000), [, , w, h] = TW_RECTS.critical, y0 = rootPosition(0, TW_HEIGHT, 0, 0)[1];
        quad(r.entity, 'critical', -w * sx / 2, y0 - h * sy / 2, w * sx, h * sy, alpha);
      } else if (r.key) {
        const [, , w, h] = TW_RECTS[r.key], t = ms / 1000;
        quad(r.entity, r.key, -w / 2, -TW_HEIGHT - t * MISS_RISE - h / 2, w, h, 1 - t);
      } else {
        if (r.sound) { Sound.playPosition(r.sound, r.entity.position); r.sound = null; } // Damage.js:616-623
        const [rx, ry] = rootPosition(ms, TW_HEIGHT, r.radius, r.lift), step = Math.min(Math.floor(ms / TICK_MS), 10);
        for (let d = 0; d < r.digits.length; d++) {
          const digit = r.digits.charCodeAt(d) - 48, [x, y, w, h] = DIGIT_FRAMES[digit][step];
          quad(r.entity, `d${digit}`, rx + d * DIGIT_SPACING + x, ry + y, w, h, 1);
        }
      }
    }
    SpriteRenderer.unbind(gl);
  }

  Damage.render = function (gl, modelView, projection, fog, tick) {
    const out = render.apply(this, arguments); // eslint-disable-line prefer-rest-params
    if (list.length && images) draw(gl, modelView, projection, fog, tick);
    return out;
  };

  return {
    contextRestored() { texGl = null; }, // G8L-211 resume-freeze: a new WebGL context (odin-rbl-context.mjs): the pieces upload again from the decoded images at the next draw
    // The packet handlers Legacy registered (EntityEngine / SkillEngine, Network.hookPacket): each runs knowing its target.
    hook(hooks, PACKET) {
      const wrap = (name, targetOf) => {
        const handler = hooks.get(PACKET.ZC[name]);
        if (typeof handler !== 'function') return;
        hooks.set(PACKET.ZC[name], function (pkt) {
          const outer = ctx, dst = EntityManager.get(targetOf(pkt));
          const tw = enabled() && Boolean(dst) && isTw(dst);
          if (tw && !images) want();
          ctx = { tw, guard: Boolean(dst?.isGuard), hits: 0, start: null, crit: false };
          try { return handler.call(this, pkt); } finally { ctx = outer; }
        });
      };
      for (const name of ['NOTIFY_ACT', 'NOTIFY_ACT2', 'NOTIFY_ACT3', 'NOTIFY_ACT_POSITION']) wrap(name, pkt => pkt.targetGID);
      for (const name of ['NOTIFY_SKILL', 'NOTIFY_SKILL2', 'NOTIFY_SKILL_POSITION']) wrap(name, pkt => pkt.targetID);
    },
    stats: () => ({ ...stats, live: list.length, ready: Boolean(images) }),
  };
}

// The page's loader: one request, cut into one small drawable per piece (decoded off the main thread by createImageBitmap).
export async function loadTwDamage(fetchImpl = fetch) {
  const response = await fetchImpl(TW_DAMAGE_URL);
  if (!response.ok) throw new Error(`tw-damage ${response.status}`);
  const atlas = await createImageBitmap(await response.blob());
  const entries = await Promise.all(Object.entries(TW_RECTS).map(async ([name, [x, y, w, h]]) => [name, await createImageBitmap(atlas, x, y, w, h)]));
  atlas.close?.();
  return Object.fromEntries(entries);
}

// One texture per piece, set as Damage.init sets its msg textures (Damage.js:214-219).
export function uploadTwDamage(gl, image) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}
