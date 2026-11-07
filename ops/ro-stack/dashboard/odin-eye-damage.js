// Odin Eye's damage anchors and reveal mask share the eye's field and lifecycle.
(function attachOdinEyeDamage(root) {
  'use strict';
  function create({ doc, log, st, CELL, ZM, FEET, safe, source, visible }) {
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
    const damageHolds = new WeakSet(), GROUND = Object.freeze([0, 0, 0]);
    const point = (p) => p && finite(p.x) && finite(p.y) ? { x: Number(p.x), y: Number(p.y) } : null;
    function projectPoint(p, self, position) {
      const [x, y, z] = position, f = st.field;
      return { x: f.win.x + (p.x - self.x + Number(x)) * CELL * ZM,
        y: f.win.y + (FEET - (p.y - self.y + Number(y) + Number(z)) * CELL) * ZM };
    }
    function projectDamage(entity, position) {
      if (!st.opened || !visible() || !st.field) return null;
      if (!Array.isArray(position) || position.length !== 3 || !position.every(finite)) return null;
      const live = safe(source.live);
      if (!live) return null;
      const held = damageHolds.has(entity) ? entity : null;
      if (!held && !finite(entity)) return null;
      const id = Number(entity);
      if (!held && (!Number.isSafeInteger(id) || id <= 0)) return null;
      const self = point(safe(() => source.position('self')) ?? { x: live.playerX, y: live.playerY });
      if (!self) return null;
      const selfId = safe(source.selfId);
      let p = null;
      if (held) p = safe(source.observed) !== false && held.map === live.map ? held : null; // Damage.free on a new map (MapRenderer.js:194,239)
      else if (finite(selfId) && id === Number(selfId)) p = self;
      else if (safe(source.observed) !== false) {
        let record, key;
        if ((record = live.monsters?.find?.((e) => Number(e.id) === id))) key = `monster:${id}`;
        else if ((record = live.players?.find?.((e) => Number(e.id) === id))) key = `player:${id}`;
        if (key) p = point(safe(() => source.position(key)) ?? record);
      }
      if (!p) return null; // No S4 table, ID guessing or fallback placement for unknown entities.
      const anchor = projectPoint(p, self, position);
      // Damage.js:346: the caller keeps this for the number's life; only this eye can issue one, so an ID is still never guessed.
      if (!held) damageHolds.add(anchor.held = { x: p.x, y: p.y, map: live.map });
      return anchor;
    }
    // A frame's lookup, the same rules as projectDamage into scratch: no object, closure or string built, as RBL reads the position it keeps (Effects/Cylinder.js:116).
    const frameSpot = { x: 0, y: 0 }, selfCell = { x: 0, y: 0 }, actorCell = { x: 0, y: 0 }, actorKeys = new Map();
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
    // Only a frame of an open, visible eye asks, about an entity or a hold that already projected when it was placed.
    function trackFx(target) {
      const live = safe(source.live);
      if (!live) return null;
      const own = positionOf('self'), fromLive = own === null || own === undefined;
      if (!readCell(selfCell, fromLive ? live.playerX : own.x, fromLive ? live.playerY : own.y)) return null;
      const observed = safe(source.observed) !== false;
      let cell = null;
      if (damageHolds.has(target)) cell = observed && target.map === live.map ? target : null;
      else {
        const id = Number(target), selfId = safe(source.selfId);
        if (finite(selfId) && id === Number(selfId)) cell = selfCell;
        else if (observed) {
          let record = recordOf(live.monsters, id);
          if (record) cell = actorInto('monster', record, id);
          else if ((record = recordOf(live.players, id))) cell = actorInto('player', record, id);
        }
      }
      if (!cell) return null;
      const f = st.field;
      frameSpot.x = f.win.x / ZM + (cell.x - selfCell.x) * CELL;
      frameSpot.y = f.win.y / ZM + FEET - (cell.y - selfCell.y) * CELL;
      return frameSpot;
    }
    // A ground effect has a cell and no actor: it is held exactly as a hit's position is, so the camera still moves under it.
    function holdGround(position) {
      const p = point(position), live = safe(source.live);
      if (!p || !live) return null;
      const held = { x: p.x, y: p.y, map: live.map };
      damageHolds.add(held);
      return held;
    }
    function projectFx(entity, offset, held, frame) {
      if (frame) return trackFx(held ?? entity);
      const p = projectDamage(held ?? entity, offset);
      return p && { x: p.x / ZM, y: p.y / ZM, held: held ?? p.held };
    }
    // Only the eye knows the map. RBL Renderer/MapRenderer.js:240,288 frees on every map load; a frame is the first this eye can see one.
    let fxMap;
    function syncFxMap(fx) {
      const map = safe(source.live)?.map;
      if (map === undefined || map === null || map === fxMap) return;
      fxMap = map; fx?.leaveMap(map);
    }
    // The last argument is a cell { x, y } (returns the count) or { position, until, persistent } (returns { count, token } for stop).
    function placeEffect(fx, id, entity, tick, related, last) {
      const named = last !== null && typeof last === 'object' && !('x' in last), position = named ? last.position : last;
      if (!st.opened || !visible() || st.destroyed || !fx) return named ? { count: 0, token: null } : 0;
      const given = position !== undefined && position !== null, origin = given ? projectFx(null, GROUND, holdGround(position)) : undefined;
      // RBL EffectManager.js:675,:703-705 uses a given position whatever the row; attachedEntity only decides whether it is copied. Engine/MapEngine/Skill.js:142: caster + cell draws on the cell.
      const owner = given ? null : entity;
      return named ? fx.hold(id, owner, tick, related, origin, last.until, last.persistent) : fx.spawn(id, owner, tick, related, origin);
    }
    function hideDamage() {
      if (!st.damage) return;
      st.damage.hidden = true;
      for (const node of Array.from(st.damage.children)) node.remove?.();
    }
    function damageMask(R) {
      if (!st.damage) return;
      st.damage.hidden = !st.opened;
      const f = st.field, radius = Math.max(0, R);
      const value = R >= f.maxDist + 40 ? '' : `radial-gradient(circle at ${f.W}px 0px, #000 ${radius.toFixed(1)}px, transparent ${(radius + 1).toFixed(1)}px)`;
      st.damage.style.maskImage = st.damage.style.webkitMaskImage = value;
      st.damage.style.maskSize = st.damage.style.webkitMaskSize = '100% 100%';
      st.damage.style.maskRepeat = st.damage.style.webkitMaskRepeat = 'no-repeat';
    }
    return { prepareDamage, projectDamage, projectFx, placeEffect, syncFxMap, hideDamage, damageMask };
  }
  root.roOdinEyeDamage = Object.freeze({ create });
})(typeof globalThis === 'object' ? globalThis : this);
