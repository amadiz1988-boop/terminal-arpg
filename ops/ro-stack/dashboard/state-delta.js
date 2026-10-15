// G8L-211: client logic for the pushed full/delta/resync stream (classic script,
// exposes globalThis.StateDelta). Pure of DOM so it is testable under node:vm.
(function (root) {
  const farmRunningPhases = new Set(['AUTO_FARM', 'RECOVERING', 'RESPAWNING', 'DEAD', 'SUPPLY', 'RETURN_TO_FARM']);
  const SUPPLY_LABEL = '補給中';

  // Native fields (DESIGN 3.1) -> the partial /api/state shape mergeDashboardState accepts.
  function project(f, cid, previous) {
    const character = { charId: cid };
    const derived = {};
    // setCharacter reads derived.* before character.*, so a value from a previous full would
    // mask the pushed one; hp/sp/zeny/weight/position are written to both.
    const pair = (value, cur, max, target = character) => {
      if (Array.isArray(value) && value.length === 2) { target[cur] = value[0]; target[max] = value[1]; }
    };
    pair(f.hp, 'hp', 'maxHp');
    pair(f.sp, 'sp', 'maxSp');
    pair(f.hp, 'hp', 'maxHp', derived);
    pair(f.sp, 'sp', 'maxSp', derived);
    pair(f.weight, 'weight', 'maxWeight', derived);
    if (f.zeny !== undefined) { character.zeny = f.zeny; derived.zeny = f.zeny; }
    if (f.map !== undefined) character.map = f.map;
    if (f.x !== undefined) { character.x = f.x; derived.playerX = f.x; }
    if (f.y !== undefined) { character.y = f.y; derived.playerY = f.y; }
    const out = { character, derived, partial: true };
    if (f.phase !== undefined) {
      derived.runtimePhase = f.phase;
      // The farming phase supersedes a dashboard-owned supply overlay; other phases leave it to the next full.
      if (f.phase === 'AUTO_FARM') derived.supplyPhase = null;
      const supplyPhase = derived.supplyPhase !== undefined ? derived.supplyPhase : previous?.derived?.supplyPhase;
      out.running = Boolean(supplyPhase) || farmRunningPhases.has(f.phase);
    }
    if (f.map !== undefined) derived.map = f.map;
    return out;
  }

  // 補給中 stays visible at least minMs. The title bar's single writer goes through show();
  // flash() replays a supply that was missed (cycles.supply grew without a SUPPLY phase).
  function createLabelHold({ minMs = 1500, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, write }) {
    let shown = null, latest = null, holdUntil = 0, timer = null;
    const put = (label) => { if (label !== shown) { shown = label; write(label); } };
    const settle = () => {
      timer = null;
      if (now() >= holdUntil) { holdUntil = 0; put(latest); } else arm();
    };
    const arm = () => { clearTimer(timer); timer = setTimer(settle, Math.max(0, holdUntil - now())); };
    return {
      show(label) {
        latest = label;
        if (label === SUPPLY_LABEL && shown !== SUPPLY_LABEL) holdUntil = now() + minMs;
        if (shown === SUPPLY_LABEL && label !== SUPPLY_LABEL && now() < holdUntil) { arm(); return; }
        clearTimer(timer);
        timer = null;
        put(label);
      },
      flash() {
        holdUntil = now() + minMs;
        put(SUPPLY_LABEL);
        arm();
      },
      pending: () => timer !== null,
    };
  }

  // Ordering rules of DESIGN 3.4. Callbacks: apply(partialState, meta), fullState(body, event),
  // reconnect(lastId|null), flashSupply(), getState() (current dashboard state).
  function createDeltaClient({ apply, fullState, reconnect, flashSupply, getState = () => null }) {
    let epoch = null, last = 0, supplyCycles = null, sawSupplyPhase = false, cid = null;
    const lastId = () => (epoch === null ? null : `${epoch}:${last}`);
    const noteCycles = (f) => {
      const supply = f.cycles?.supply;
      if (f.phase === 'SUPPLY' || f.phase === 'INVENTORY_MAINTENANCE') sawSupplyPhase = true;
      if (Number.isFinite(supply)) {
        if (supplyCycles !== null && supply > supplyCycles && !sawSupplyPhase) flashSupply?.();
        supplyCycles = supply;
        sawSupplyPhase = false;
      }
    };
    return {
      lastId,
      handle(type, data) {
        if (!data || typeof data !== 'object') return 'ignored';
        if (type === 'full') {
          if (!Number.isSafeInteger(data.seq) || typeof data.epoch !== 'string') return 'ignored';
          epoch = data.epoch;
          last = data.seq;
          cid = data.cid;
          if (data.state) fullState(data.state, data);
          noteCycles(data.f ?? {});
          const projected = project(data.f ?? {}, cid, getState());
          apply(projected, { type, seq: last });
          return 'full';
        }
        if (type === 'resync') { reconnect(lastId()); return 'resync'; }
        if (type === 'heartbeat') {
          if (epoch !== null && data.epoch === epoch && Number.isSafeInteger(data.seq) && data.seq > last) { reconnect(lastId()); return 'tail-gap'; }
          return 'ok';
        }
        if (type !== 'delta') return 'ignored';
        if (epoch === null) return 'wait';
        if (data.epoch !== epoch) { epoch = null; last = 0; reconnect(null); return 'epoch'; }
        if (data.seq <= last) return 'dup';
        if (data.seq > last + 1) { reconnect(lastId()); return 'gap'; }
        last = data.seq;
        noteCycles(data.f ?? {});
        const projected = project(data.f ?? {}, cid, getState());
        apply(projected, { type, seq: last });
        return 'applied';
      },
    };
  }

  root.StateDelta = { project, createLabelHold, createDeltaClient, SUPPLY_LABEL };
})(globalThis);
