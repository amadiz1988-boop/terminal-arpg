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
    function projectPoint(p, self, position) {
      const [x, y, z] = position, f = st.field;
      return { x: f.win.x + (p.x - self.x + Number(x)) * CELL * ZM,
        y: f.win.y + (FEET - (p.y - self.y + Number(y) + Number(z)) * CELL) * ZM };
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
      const changed = name !== sightMapName || (identity && sightIdentity && identity !== sightIdentity), freed = changed && sightMapName !== null;
      if (changed) {
        sightMapName = name; sightMap = { name }; sightSelf = false; sightIdentity = null;
      }
      if (self) { sightX = self.x; sightY = self.y; sightSelf = true; sightIdentity = identity; }
      return freed;
    }
    function answerSight(dx, dy, position, held) {
      const f = st.field;
      sightAnswer.x = f.win.x + (dx + position[0]) * CELL * ZM;
      sightAnswer.y = f.win.y + (FEET - (dy + position[1] + position[2]) * CELL) * ZM;
      sightAnswer.held = held;
      return sightAnswer;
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
    // Sight's answer is one reused object: read it before the next call (the number view and the FX host both do).
    function projectDamage(entity, position) {
      if (!st.opened || !visible() || !st.field) return null;
      if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)) return null;
      const held = damageHolds.has(entity) ? entity : null;
      if (!held && !finite(entity)) return null;
      const id = Number(entity);
      if (!held && (!Number.isSafeInteger(id) || id <= 0)) return null;
      syncSight();
      if (held?.sight) {
        if (held.map !== sightMap) return null; // Damage.free: sight's own map, on the clock the scene paints with.
        return answerSight(held.x - sightX * SIGHT_X, held.y - sightY * SIGHT_Y, position, undefined);
      }
      const seen = sightSelf ? sightEntity(id) : null;
      if (seen) return answerSight((seen.x - sightX) * SIGHT_X, (seen.y - sightY) * SIGHT_Y, position, holdOf(seen));
      const live = safe(source.live);
      if (!live) return null;
      const self = point(safe(() => source.position('self')) ?? { x: live.playerX, y: live.playerY });
      if (!self) return null;
      const selfId = safe(source.selfId);
      let p = null;
      if (held) p = held.map === live.map ? held : null; // Damage.free on a new map (MapRenderer.js:194,239)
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
    return { prepareDamage, projectDamage, keepDamage, syncSight, hideDamage, damageMask };
  }
  root.roOdinEyeDamage = Object.freeze({ create });
})(typeof globalThis === 'object' ? globalThis : this);
