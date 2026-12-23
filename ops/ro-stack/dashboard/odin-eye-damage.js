// Odin Eye's damage anchors and reveal mask share the eye's field and lifecycle.
(function attachOdinEyeDamage(root) {
  'use strict';
  function create({ doc, log, st, CELL, ZM, FEET, GROUND_CELL, safe, source, visible }) {
    function prepareDamage(m, key) {
      if (!st.damage) {
        st.damage = doc.createElement('div');
        st.damage.className = 'odin-eye-damage';
        st.damage.setAttribute('aria-hidden', 'true');
        Object.assign(st.damage.style, { position: 'absolute', zIndex: '0', pointerEvents: 'none', overflow: 'hidden' });
        // Same stacking plane as the world canvas, after it and before the masked LOG; beams remain above both.
        log.before?.(st.damage);
      }
      Object.assign(st.damage.style, { left: `${m.left}px`, top: `${m.top}px`, width: `${m.w}px`, height: `${m.h}px` });
      if (st.damageSize !== key) {
        const path = st.field.revShards.map((s) => `M${s.p[0].join(',')}L${s.p[1].join(',')}L${s.p[2].join(',')}Z`).join('');
        st.damage.style.clipPath = `path("${path}")`;
        st.damageSize = key;
      }
    }
    // Numeric xyz offsets use the same top-down world projection as battleView/drawUnder.
    // Damage.js:581-649 adds xyz to the entity position; z is height above its feet, not a panel percentage.
    const finite = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(Number(v));
    const damageHolds = new WeakSet();
    const point = (p) => p && finite(p.x) && finite(p.y) ? { x: Number(p.x), y: Number(p.y) } : null;
    function projectPointInto(out, p, self, position) {
      const v = st.view, x = position[0], y = position[1], z = position[2]; // st.view：半開＝谷底重心，全開＝LOG 中心
      out.x = v.x + (p.x - self.x + Number(x)) * CELL * ZM;
      out.y = v.y + (FEET - (p.y - self.y + Number(y) + Number(z)) * CELL) * ZM;
      return out;
    }
    // While the eye is open sight is where an entity is: the table the scene paints from (rift-core view), read once per eye frame, at that frame's t.
    // Sight stands on the ground's projection, both axes (odin-ground.js project; Legacy has one camera matrix, Camera.js:242, and a cell of 35 px, SpriteRenderer.js:96-99); the minimap's markers stay at CELL.
    // That projection is linear, so one call here answers every query with no object per target. No ground module, no sight. A sight hold stores eye cells, so the FX engine's held delta (cell = CELL) lands right.
    const groundCell = root.roOdinGround?.project(1, 1, GROUND_CELL);
    const SIGHT_X = groundCell?.x / CELL, SIGHT_Y = -groundCell?.y / CELL;
    const readSight = () => groundCell ? source.sight(st.sightAt) : null;
    const sightHolds = new WeakMap(), sightAnswer = { x: 0, y: 0, held: undefined };
    let sightFrame = null, sightEntities = null, sightMapName = null, sightMap = null, sightIdentity = null, sightSelf = false, sightX = 0, sightY = 0;
    // A counted scan: this runs per target per frame, so no callback, copy or index rebuild.
    function sightEntity(id) {
      if (!sightEntities) return null;
      for (let n = 0; n < sightEntities.length; n++) {
        const e = sightEntities[n];
        if (e?.id === id && Number.isFinite(e.x) && Number.isFinite(e.y)) return e;
      }
      return null;
    }
    // Called first by the eye's frame, the one place nothing is walking the numbers or the effects: true when this frame's sight freed them.
    // Until a query has read a map nothing stands on sight, so that frame has nothing to free and no reason to read: the lane's queue stays the tick's to advance (test-g211-odin-sight-mutations: frame: app ignores it).
    function syncSight(frame) {
      if (sightFrame === st.sightAt || (frame && sightMapName === null)) return false;
      sightFrame = st.sightAt;
      const view = sightFrame === null ? null : safe(readSight), name = view?.map ?? null;
      sightEntities = name !== null ? view.entities : null;
      const self = sightEntity(view?.selfId ?? NaN), identity = self?.identity ?? null;
      // Damage.free and EffectManager.free (MapRenderer.js:194,238-240): a new map, or a warp within one, since every base makes a new self (odin-entities.js base). A new object per visit: what they dropped does not revive on the way back.
      const changed = name !== sightMapName || (identity && sightIdentity && identity !== sightIdentity);
      if (changed) {
        sightMapName = name; sightMap = { name }; sightSelf = false; sightIdentity = null;
      }
      if (self) { sightX = self.x; sightY = self.y; sightSelf = true; sightIdentity = identity; }
      return changed;
    }
    // The answer lands in `out`: sight's one reused object for a frame's lookup, the caller's own for projectDamageInto.
    function answerSight(dx, dy, position, held, out = sightAnswer) {
      const v = st.view;
      out.x = v.x + (dx + position[0]) * CELL * ZM;
      out.y = v.y + (FEET - (dy + position[1] + position[2]) * CELL) * ZM;
      out.held = held;
      return out;
    }
    // Damage.js:346: a number keeps its entity object, so the hold is that entity's and follows it until it leaves the table. The same object frame after frame.
    function holdOf(entity) {
      const key = entity.identity ?? entity;
      let hold = sightHolds.get(key);
      if (!hold) { hold = { x: 0, y: 0, map: sightMap, sight: true }; sightHolds.set(key, hold); damageHolds.add(hold); }
      hold.x = entity.x * SIGHT_X; hold.y = entity.y * SIGHT_Y; hold.map = sightMap;
      return hold;
    }
    // An effect that is not attached stays where it started (EffectManager.js:609-621), so spawning takes a copy: once per effect, not per frame.
    function keepDamage(hold) {
      const kept = { ...hold };
      damageHolds.add(kept);
      return kept;
    }
    // Where a cell offset of an entity (or of a hold) is on the eye, written into the caller's `out` ({ x, y, held }); null when it is nowhere.
    // Nothing is built for a lookup: the scratch cells below stand in for the points, a counted scan for find(), positionOf for safe(() => ...).
    // out.held is the caller's own hold, as Damage.js:346 keeps one entity object for a number's whole life: a hold the eye issued before is
    // rewritten in place (no new object, no WeakSet entry), anything else is replaced by a new one. Give each number its own `out` and never
    // keep out.held past the next call; the answer of a held entity or of sight carries no new hold (undefined or sight's own).
    function projectDamageInto(out, entity, position) { return projectAt(out, entity, position, false); }
    function projectAt(out, entity, position, copyLive) {
      if (!st.opened || !visible() || !st.field) return null;
      if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)) return null; // every(fn) with a builtin: no closure, no array
      const held = damageHolds.has(entity) ? entity : null;
      if (!held && !finite(entity)) return null;
      const id = Number(entity);
      if (!held && (!Number.isSafeInteger(id) || id <= 0)) return null;
      syncSight();
      if (held?.sight) {
        if (held.map !== sightMap) return null; // Damage.free: sight's own map, on the clock the scene paints with.
        return answerSight(held.x - sightX * SIGHT_X, held.y - sightY * SIGHT_Y, position, undefined, out);
      }
      const seen = sightSelf ? sightEntity(id) : null;
      if (seen) return answerSight((seen.x - sightX) * SIGHT_X, (seen.y - sightY) * SIGHT_Y, position, holdOf(seen), out);
      const live = safe(source.live);
      if (!live) return null;
      const own = positionOf('self'), fromLive = own === null || own === undefined;
      if (!readCell(selfCell, fromLive ? live.playerX : own.x, fromLive ? live.playerY : own.y)) return null;
      const selfId = safe(source.selfId);
      let p = null;
      if (held) p = held.map === live.map ? held : null; // Damage.free on a new map (MapRenderer.js:194,239)
      else if (finite(selfId) && id === Number(selfId)) p = selfCell;
      else if (safe(source.observed) !== false) {
        let record = recordOf(live.monsters, id);
        if (record) p = actorInto('monster', record, id);
        else if ((record = recordOf(live.players, id))) p = actorInto('player', record, id);
      }
      if (!p) return null; // No S4 table, ID guessing or fallback placement for unknown entities.
      if (copyLive) out = { x: 0, y: 0, held: undefined }; // the copying form's old-path answer is its own, as before
      projectPointInto(out, p, selfCell, position);
      // Damage.js:346: the caller keeps this for the number's life; only this eye can issue one, so an ID is still never guessed.
      if (held) out.held = undefined;
      else {
        let hold = out.held;
        if (hold && !hold.sight && damageHolds.has(hold)) { hold.x = p.x; hold.y = p.y; hold.map = live.map; }
        else damageHolds.add(hold = { x: p.x, y: p.y, map: live.map });
        out.held = hold;
      }
      return out;
    }
    // The old entry, behaviour unchanged: sight's answer is one reused object (read it before the next call), the old path's a new object with a new hold.
    function projectDamage(entity, position) {
      return projectAt(sightAnswer, entity, position, true);
    }
    // A frame's lookup, the same rules as projectDamage into scratch: no object, closure or string built, as RBL reads the position it keeps (Effects/Cylinder.js:116).
    const frameSpot = { x: 0, y: 0 }, selfCell = { x: 0, y: 0 }, actorCell = { x: 0, y: 0 }, actorKeys = new Map(), GROUND = Object.freeze([0, 0, 0]);
    function positionOf(key) { try { return source.position(key); } catch { return null; } }
    function readCell(out, x, y) {
      if (!finite(x) || !finite(y)) return false;
      out.x = Number(x); out.y = Number(y);
      return true;
    }
    function recordOf(list, id) {
      if (!Array.isArray(list)) return null;
      for (let n = 0; n < list.length; n++) if (Number(list[n].id) === id) return list[n];
      return null;
    }
    // Built once per actor; 256 is far past what one view holds, and the only cost of forgetting one is one string.
    function actorKey(kind, id) {
      const slot = kind === 'monster' ? id : -id;
      let key = actorKeys.get(slot);
      if (key === undefined) {
        if (actorKeys.size >= 256) actorKeys.clear();
        actorKeys.set(slot, key = `${kind}:${id}`);
      }
      return key;
    }
    function actorInto(kind, record, id) {
      const p = positionOf(actorKey(kind, id)) ?? record;
      return readCell(actorCell, p.x, p.y) ? actorCell : null;
    }
    // The numbers' own formula (answerSight), so a hit's number and its effect cannot part: one Y for both, whatever the ground's axes.
    function fxSpot(dx, dy, out) {
      const p = answerSight(dx, dy, GROUND, undefined);
      out.x = p.x / ZM; out.y = p.y / ZM;
      return out;
    }
    // Only a frame of an open, visible eye asks, about an entity or a hold that already projected when it was placed. The same rules as projectDamage, in its order: sight first, the old path only for what sight does not hold.
    // The answer is written into `out` (the engine's own anchor via fxProjectInto, else the one shared frameSpot).
    function trackFx(target, out = frameSpot) {
      const held = damageHolds.has(target);
      if (held && target.sight) return target.map === sightMap ? fxSpot(target.x - sightX * SIGHT_X, target.y - sightY * SIGHT_Y, out) : null;
      const id = held ? NaN : Number(target), seen = sightSelf ? sightEntity(id) : null;
      // The entity's own hold follows it here as in projectDamage. Sight's rows carry a stable identity (odin-entities.js:171), so this builds nothing.
      if (seen) { holdOf(seen); return fxSpot((seen.x - sightX) * SIGHT_X, (seen.y - sightY) * SIGHT_Y, out); }
      const live = safe(source.live), own = positionOf('self'), fromLive = own === null || own === undefined;
      if (!live || !readCell(selfCell, fromLive ? live.playerX : own.x, fromLive ? live.playerY : own.y)) return null;
      const observed = safe(source.observed) !== false;
      let cell = null;
      if (held) cell = target.map === live.map ? target : null;
      else {
        const mine = safe(source.selfId);
        if (finite(mine) && Number(mine) === id) cell = selfCell;
        else if (observed) {
          let record = recordOf(live.monsters, id);
          if (record) cell = actorInto('monster', record, id);
          else if ((record = recordOf(live.players, id))) cell = actorInto('player', record, id);
        }
      }
      return cell ? fxSpot(cell.x - selfCell.x, cell.y - selfCell.y, out) : null;
    }
    // Damage.js:346,583-650: a number keeps its one entity object and reads entity.position every frame, so a number whose entity left
    // stays where it was last seen. `hold` is that object here: the number's own, made once when it spawns ({ x, y, map, known }).
    // Whoever answers this frame (sight's table first, as projectDamage, else the live list), the answer is written into the hold in
    // place in one unit, world cells and the map's name; no answer writes nothing. The number is drawn only from its hold, through this
    // frame's camera (sight's while sight has the player, else the player's live cell). Nothing is built: the answer is sight's one
    // reused object (answerSight), so read it before the next call. A frame of a closed eye asks nothing.
    function keepAt(hold, x, y, map) { hold.x = x; hold.y = y; hold.map = map; hold.known = true; }
    function liveCellOf(live, id) {
      const me = safe(source.selfId);
      if (finite(me) && id === Number(me)) return selfCell;
      if (safe(source.observed) === false) return null;
      const monster = recordOf(live.monsters, id);
      if (monster) return actorInto('monster', monster, id);
      const player = recordOf(live.players, id);
      return player ? actorInto('player', player, id) : null;
    }
    function trackDamage(target, hold) {
      if (!(st.opened && visible() && st.field)) return null;
      if (typeof hold !== 'object' || Object.isFrozen(hold)) return null; // Object.isFrozen(null) is true: null is no hold either
      syncSight();
      const live = safe(source.live), own = positionOf('self'), tracked = own !== null && own !== undefined;
      const liveSelf = !!live && (tracked ? readCell(selfCell, own.x, own.y) : readCell(selfCell, live.playerX, live.playerY));
      const id = finite(target) ? Number(target) : NaN;
      if (id >= 1 && Number.isSafeInteger(id)) {
        const seen = sightSelf && sightEntity(id);
        if (seen) keepAt(hold, seen.x, seen.y, sightMapName);
        else if (liveSelf) {
          const cell = liveCellOf(live, id);
          if (cell) keepAt(hold, cell.x, cell.y, live.map);
        }
      }
      if (hold.known !== true) return null;
      if (sightSelf) return hold.map === sightMapName ? answerSight((hold.x - sightX) * SIGHT_X, (hold.y - sightY) * SIGHT_Y, GROUND, undefined) : null;
      return liveSelf && hold.map === live.map ? answerSight(hold.x - selfCell.x, hold.y - selfCell.y, GROUND, undefined) : null;
    }
    // A ground effect has a cell and no actor: it is held exactly as a hit's position is, so the camera still moves under it. Under sight that is the ground's axes and sight's map.
    function holdGround(position) {
      const p = point(position);
      if (!p) return null;
      syncSight();
      const ours = sightSelf ? { sight: true, x: p.x * SIGHT_X, y: p.y * SIGHT_Y, map: sightMap } : null, map = ours ? null : safe(source.live);
      if (!ours && !map) return null;
      const held = ours ?? { x: p.x, y: p.y, map: map.map };
      damageHolds.add(held);
      return held;
    }
    const spotAnswer = { x: 0, y: 0, held: undefined }, spawnAnswer = { x: 0, y: 0, held: undefined };
    function spawnSpot(held) {
      spotAnswer.held = undefined;
      const p = projectDamageInto(spotAnswer, held, GROUND);
      return p && { x: p.x, y: p.y, held }; // Placing only asks that it projects; every frame looks up its own spot.
    }
    // Only the eye knows the map, and sight's map is the one the scene paints. RBL Renderer/MapRenderer.js:240,288 frees on every map load; a frame is the first this eye can see one.
    // A warp within one map (a new self on the same name) is freeSight's: the eye frees before this runs, and a name alone cannot see it.
    let fxMap;
    function fxMapName() {
      syncSight();
      return sightMapName ?? safe(source.live)?.map;
    }
    // A frame with no effect reads no lane: it goes by the map sight last named.
    function syncFxMap(fx) {
      const map = fx?.busy() ? fxMapName() : sightMapName ?? safe(source.live)?.map;
      if (map === undefined || map === null || map === fxMap) return;
      fxMap = map; fx?.leaveMap(map);
    }
    // The last argument is a cell { x, y } (returns the count) or { position, until, persistent } (returns { count, token } for stop).
    function placeEffect(fx, id, entity, tick, related, last) {
      const named = last !== null && typeof last === 'object' && !('x' in last), position = named ? last.position : last;
      const ready = st.opened && visible() && !st.destroyed && fx;
      if (!ready) return named ? { count: 0, token: null } : 0;
      const given = position !== undefined && position !== null, origin = given ? spawnSpot(holdGround(position)) : undefined;
      // RBL EffectManager.js:675,:703-705 uses a given position whatever the row; attachedEntity only decides whether it is copied. Engine/MapEngine/Skill.js:142: caster + cell draws on the cell.
      const owner = given ? null : entity;
      // S17: a ground effect sounds from its cell (RBL EffectManager.js:737 plays at the effect's position), an actor's from the actor.
      const cell = given ? [position.x, position.y] : undefined;
      return named ? fx.hold(id, owner, tick, related, origin, last.until, last.persistent, cell) : fx.spawn(id, owner, tick, related, origin, cell);
    }
    // The FX engine's host (odin-eye.js passes it as project). A frame's lookup answers from scratch; a spawn is read once, with no hold yet.
    function fxProject(entity, offset, held, frame) {
      if (frame) return trackFx(held ?? entity);
      spawnAnswer.held = undefined; // a spawn is a new hold, never the last spawn's
      const p = projectDamageInto(spawnAnswer, held ?? entity, offset);
      if (!p) return p;
      const kept = p.held; let copy; // Read only at spawn, with no hold yet; an attached effect asks every frame and never takes a copy. Every instance of one hit reads the same copy: one anchor (engine onCue).
      return { x: p.x / ZM, y: p.y / ZM, get held() { return copy ??= keepDamage(kept); } };
    }
    // The engine's frame lookup (projectInto): same answer as fxProject(…, true), written into the engine's anchor { x, y }; null when nowhere.
    function fxProjectInto(out, entity, offset, held) { return trackFx(held ?? entity, out); }
    function hideDamage() {
      if (!st.damage) return;
      st.damage.hidden = true;
      for (const node of Array.from(st.damage.children)) node.remove?.();
    }
    let masked = null; // g211-fps-main: the mask the layer wears: every frame asks, and once the reveal is over the answer is the same
    function damageMask(R) {
      if (!st.damage) return;
      st.damage.hidden = !st.opened;
      const f = st.field, radius = Math.max(0, R);
      const value = R >= f.maxDist + 40 ? '' : `radial-gradient(circle at ${f.W}px 0px, #000 ${radius.toFixed(1)}px, transparent ${(radius + 1).toFixed(1)}px)`;
      if (masked === value) return;
      masked = value;
      st.damage.style.maskImage = st.damage.style.webkitMaskImage = value;
      st.damage.style.maskSize = st.damage.style.webkitMaskSize = '100% 100%';
      st.damage.style.maskRepeat = st.damage.style.webkitMaskRepeat = 'no-repeat';
    }
    return { prepareDamage, projectDamage, projectDamageInto, trackDamage, keepDamage, syncSight, trackFx, placeEffect, syncFxMap, fxProject, fxProjectInto, hideDamage, damageMask };
  }
  root.roOdinEyeDamage = Object.freeze({ create });
})(typeof globalThis === 'object' ? globalThis : this);
