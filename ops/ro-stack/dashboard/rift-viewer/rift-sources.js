(function attachRiftSources(root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.roRiftSources = api;
})(typeof globalThis === 'object' ? globalThis : this, function buildRiftSources(root) {
  'use strict';

  // A source feeds the rift with { snapshot, position, lines, status } calls.
  // The live source is read-only: GET requests on existing Dashboard routes,
  // never a command, never a second game connection.

  function createLiveSource(options = {}) {
    const fetchImpl = options.fetchImpl ?? root.fetch?.bind(root);
    const positionMs = options.positionMs ?? 500;
    const eventsMs = options.eventsMs ?? 600;
    const viewerId =
      options.viewerId ??
      (root.crypto?.randomUUID ? root.crypto.randomUUID() : 'rift-' + Date.now());
    let timers = [];
    let cursor = null;
    let running = false;
    let sink = null;
    let busy = { position: false, events: false };

    async function getJson(url) {
      const response = await fetchImpl(url, { credentials: 'same-origin', cache: 'no-store' });
      if (response.status === 401 || response.status === 403) {
        const error = new Error('AUTH_REQUIRED');
        error.code = 'AUTH_REQUIRED';
        throw error;
      }
      if (!response.ok) throw new Error('HTTP_' + response.status);
      return response.json();
    }

    function report(error) {
      sink?.status(error?.code === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : 'UNAVAILABLE');
    }

    async function pollPosition() {
      if (!running || busy.position) return;
      busy.position = true;
      try {
        const payload = await getJson('/api/live-position');
        if (payload?.available) sink.position(payload.map, Number(payload.x), Number(payload.y));
      } catch (error) {
        report(error);
      } finally {
        busy.position = false;
      }
    }

    async function pollEvents() {
      if (!running || busy.events) return;
      busy.events = true;
      try {
        const params = new URLSearchParams({ viewer: viewerId, interest: 'COMBAT_PAGE', view: 'high' });
        if (Number.isInteger(cursor)) params.set('cursor', String(cursor));
        const payload = await getJson('/api/events?' + params);
        const nextCursor = Number(payload?.cursor);
        // A reset replays the recent tail; those lines already happened, so
        // they are not staged again as fresh combat.
        const replay = payload?.reset === true || !Number.isInteger(cursor);
        if (Number.isInteger(nextCursor)) cursor = nextCursor;
        if (payload?.live) sink.snapshot(payload.live);
        if (!replay) sink.lines(payload?.lines ?? []);
        sink.status('LIVE');
      } catch (error) {
        report(error);
      } finally {
        busy.events = false;
      }
    }

    return {
      kind: 'live',
      async start(nextSink) {
        sink = nextSink;
        running = true;
        sink.status('CONNECTING');
        // Appearance (sex, hair, equipped items) for the paper doll; read-only.
        getJson('/api/session')
          .then((session) => {
            if (running && session?.account)
              sink.appearance?.({ sex: session.account.sex, hair: session.account.hair, equipment: session.equipment ?? [] });
          })
          .catch(() => {});
        try {
          const snapshot = await getJson('/api/combat-snapshot');
          const initialCursor = Number(snapshot?.cursor);
          if (Number.isInteger(initialCursor)) cursor = initialCursor;
          if (snapshot?.live) sink.snapshot(snapshot.live);
          sink.status('LIVE');
        } catch (error) {
          report(error);
        }
        if (!running) return;
        timers = [
          setInterval(() => void pollPosition(), positionMs),
          setInterval(() => void pollEvents(), eventsMs),
        ];
      },
      stop() {
        running = false;
        for (const timer of timers) clearInterval(timer);
        timers = [];
      },
    };
  }

  // Deterministic demonstration feed. It emits the same payload shapes and the
  // same combat-line grammar as the live Dashboard so the full parsing and
  // playback path is exercised; it is labelled as a demonstration in the UI.
  function createFixtureSource(options = {}) {
    const map = options.map ?? 'prt_fild08';
    const origin = options.origin ?? { x: 175, y: 155 };
    const tickMs = options.tickMs ?? 500;
    let seed = options.seed ?? 20260929;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const kinds = [
      { mobId: 1002, name: '波利', hp: 55 },
      { mobId: 1063, name: '瘋兔', hp: 60 },
      { mobId: 1007, name: '綠棉蟲', hp: 63 },
    ];
    let nextEntity = 110_000_001;
    let timer = null;
    let sink = null;
    let clock = 0;
    const player = { x: origin.x, y: origin.y, hp: 420, maxHp: 420 };
    const monsters = [];
    let plan = { state: 'SEEK', target: null, nextSwing: 0 };
    const pendingRespawns = [];

    function spawn(kindIndex) {
      const kind = kinds[kindIndex % kinds.length];
      const monster = {
        id: String(nextEntity++),
        mobId: kind.mobId,
        name: kind.name,
        x: origin.x + Math.round((random() - 0.5) * 16),
        y: origin.y + Math.round((random() - 0.5) * 12),
        hp: kind.hp,
        maxHp: kind.hp,
        kindIndex,
      };
      monsters.push(monster);
    }

    function snapshot() {
      return {
        map,
        mapWidth: 400,
        mapHeight: 400,
        jobId: options.jobId ?? 0,
        hp: player.hp,
        maxHp: player.maxHp,
        playerX: player.x,
        playerY: player.y,
        monsters: monsters.map(({ id, mobId, x, y, hp }) => ({ id, mobId, x, y, hp })),
      };
    }

    function stepToward(entity, tx, ty, cells) {
      for (let index = 0; index < cells; index += 1) {
        const dx = Math.sign(tx - entity.x);
        const dy = Math.sign(ty - entity.y);
        if (Math.max(Math.abs(tx - entity.x), Math.abs(ty - entity.y)) <= 1) return true;
        entity.x += dx;
        entity.y += dy;
      }
      return Math.max(Math.abs(tx - entity.x), Math.abs(ty - entity.y)) <= 1;
    }

    function tick() {
      clock += tickMs;
      const lines = [];
      for (let index = pendingRespawns.length - 1; index >= 0; index -= 1)
        if (pendingRespawns[index].at <= clock) {
          spawn(pendingRespawns[index].kindIndex);
          pendingRespawns.splice(index, 1);
        }
      for (const monster of monsters)
        if (monster !== plan.target && random() < 0.18) {
          monster.x += Math.round((random() - 0.5) * 2);
          monster.y += Math.round((random() - 0.5) * 2);
        }
      if (plan.state === 'SEEK') {
        let best = null;
        for (const monster of monsters) {
          const distance = Math.hypot(monster.x - player.x, monster.y - player.y);
          if (!best || distance < best.distance) best = { monster, distance };
        }
        if (best) {
          plan = { state: 'APPROACH', target: best.monster, nextSwing: 0 };
          lines.push('You are now attacking Monster ' + best.monster.name + ' (' + best.monster.id + ')');
        }
      } else if (plan.state === 'APPROACH') {
        if (stepToward(player, plan.target.x, plan.target.y, 3)) {
          plan.state = 'FIGHT';
          plan.nextSwing = clock;
        }
      } else if (plan.state === 'FIGHT' && clock >= plan.nextSwing) {
        const target = plan.target;
        const damage = 9 + Math.floor(random() * 18);
        target.hp = Math.max(0, target.hp - damage);
        lines.push('You attack Monster ' + target.name + ' (' + target.id + ') (Dmg: ' + damage + ')');
        plan.nextSwing = clock + tickMs * 2;
        if (target.hp === 0) {
          lines.push('Target Monster ' + target.name + ' (' + target.id + ') died');
          if (random() < 0.6) lines.push('Item added to inventory: 傑勒比結晶 (909) x 1');
          monsters.splice(monsters.indexOf(target), 1);
          pendingRespawns.push({ at: clock + tickMs * 10, kindIndex: target.kindIndex });
          plan = { state: 'REST', target: null, nextSwing: clock + tickMs * 3 };
        }
      } else if (plan.state === 'REST' && clock >= plan.nextSwing) {
        plan = { state: 'SEEK', target: null, nextSwing: 0 };
      }
      const deliver = () => {
        if (!sink) return;
        sink.snapshot(snapshot());
        if (lines.length) sink.lines(lines);
      };
      if (options.manual) deliver();
      else setTimeout(deliver, Math.floor(random() * tickMs * 0.32));
    }

    return {
      kind: 'fixture',
      // Manual mode advances the demonstration one tick at a time (tests).
      step: tick,
      start(nextSink) {
        sink = nextSink;
        if (!monsters.length) for (let index = 0; index < 4; index += 1) spawn(index);
        sink.status('DEMO');
        // Demonstration look: a novice holding a Long Sword (1102).
        sink.appearance?.({ sex: options.sex ?? 'M', hair: options.hair ?? 5, equipment: options.equipment ?? [{ itemId: 1102, slot: 'rightHand', equipMask: 2 }] });
        sink.snapshot(snapshot());
        if (!options.manual) timer = setInterval(tick, tickMs);
      },
      stop() {
        if (timer !== null) clearInterval(timer);
        timer = null;
        sink = null;
      },
    };
  }

  // Dashboard source: the Player Web already receives combat lines, the live
  // projection and appearance. It pushes them here, so the rift adds no
  // request of its own and never becomes a second observer.
  function createPushSource(options = {}) {
    const getLive = options.getLive ?? (() => null);
    const getAppearance = options.getAppearance ?? (() => null);
    let sink = null;
    let timer = null;
    let appearanceKey = '';
    function syncAppearance() {
      const appearance = getAppearance();
      if (!sink || !appearance) return;
      const key = JSON.stringify(appearance);
      if (key === appearanceKey) return;
      appearanceKey = key;
      sink.appearance?.(appearance);
    }
    return {
      kind: 'dashboard',
      start(nextSink) {
        if (timer !== null) clearInterval(timer);
        sink = nextSink;
        appearanceKey = '';
        sink.status('LIVE');
        const live = getLive();
        if (live) sink.snapshot(live);
        syncAppearance();
        timer = setInterval(syncAppearance, options.appearanceIntervalMs ?? 2000);
      },
      stop() {
        if (timer !== null) clearInterval(timer);
        timer = null;
        sink = null;
      },
      isRunning: () => sink !== null,
      pushLines(lines) {
        if (sink && Array.isArray(lines) && lines.length) sink.lines(lines);
      },
      pushEvents(events) {
        if (sink && Array.isArray(events) && events.length) sink.events?.(events);
      },
      pushLive(live, serverMs) {
        if (sink && live) sink.snapshot(live, serverMs);
      },
      pushPosition(map, x, y, serverMs) {
        if (sink) sink.position(map, Number(x), Number(y), serverMs);
      },
    };
  }

  return { createLiveSource, createFixtureSource, createPushSource };
});
