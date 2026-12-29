// Structured successor of e4902ed21 rift-core: no LOG parser, snapshots or polling.
// The ST minimum-offset clock already lives in combat-timeline; keep one implementation.
import { COMBAT_TIMELINE, createServerClock } from '../combat-timeline.mjs';
import { commandOutcome } from '../command-outcome.mjs';
import { createEntityStore } from '../odin-entities.js';
export { createServerClock };

export function applySightEvent(store, event) {
  return store.apply(event);
}

// Pure playback driver. W-SIGHT-3 calls view/due from its existing render pass;
// the timestamps, lane order and entity identities here are shared by picture and LOG.
// states (S16-B, odin-sight-states.mjs): told of every event the store applied, in the same advance; absent, nothing changes.
// cells (G8L-211 P1): the open eye's map-cells loader (odin-map-cells.mjs) for the ported Legacy PathFinding; absent, every cell walks.
// G8L-211 07: one-shot events are dispatched one by one, as Legacy handles each packet when it arrives (MapEngine/Entity.js:2983-3065 hooks,
// onEntityCastSkill / onEntityUseSkill / Skill.js onSkillToGround). The store keeps only the latest of each on its entity (a state); a
// frame's view also carries `events`: every cast / use / gnd applied since the last due(), in Native's lane order, two of a frame both there.
export const ONE_SHOT = Object.freeze(new Set(['cast', 'use', 'gnd']));
const NO_EVENTS = Object.freeze([]);
export function createTimeline({ delayMs = COMBAT_TIMELINE.playbackDelayMs, maxQueued = 4096, serverClock = createServerClock(), states = null, cells = null } = {}) {
  maxQueued = Number.isSafeInteger(maxQueued) && maxQueued > 0 ? Math.min(maxQueued, 4096) : 4096;
  const store = createEntityStore({ cells });
  let epoch = null, cid = null, ss = -1, blocked = true;
  let pending = [], cues = [], ready = [], renderedAt = -Infinity, lost = 0;
  // G8L-211 town explore (DESIGN §11): the viewer's own walk (mv / stop of base.self.id) skips the playback delay and plays as it arrives, as
  // Legacy handles a packet on arrival (Engine/MapEngine/Entity.js onEntityMove); every other event keeps the delay (combat-timeline decision q6).
  let self = null, fast = [];
  const gust = new WeakSet(); // 陣風清單攤出來的
  const own = event => (event.e === 'mv' || event.e === 'stop' || gust.has(event)) && event.id === self;
  // 自然力：同一拍被陣風推到的人，Native 併成一則（clif_sight.inc clif_sight_force_end；一人三則的話，同畫面 41 人就超過它每秒 120 則）。
  // who 一人一列：[編號, 推了幾格] 或再加 [x, y]＝推到哪。沒有 x、y 的不移：已經自己走開，mv 先到了。這裡攤回一人一則，後面照原廠擊退（slide＋stop）走。
  // 自己那一組都不等播放延遲（下面 ingest）：晚到的 slide 會把已經走開的自己拉回來。看不懂的原樣交給 validate 退掉，等下一張完整畫面。
  const row = r => Array.isArray(r) && (r.length === 2 || r.length === 4) && r.every(Number.isSafeInteger);
  function spread(event) {
    if (event?.e !== 'force' || !Array.isArray(event.who) || !event.who.length || !event.who.every(row)) return [event];
    const { who, ...told } = event;
    return who.flatMap(([id, cells, x, y]) => {
      const force = { ...told, id, cells }; gust.add(force); if (x === undefined) return [force];
      const stop = { e: 'stop', id, x, y, at: event.at }, slide = { ...stop, e: 'slide' }; gust.add(slide); return [slide, stop, force];
    });
  }
  // applied: one-shots since the last due() (at most maxQueued, past that counted lost); events: the list the last due() took.
  // sink (listen): every applied event, one call each, in lane order (the plan B packet feed, odin-rbl-feed.mjs).
  let applied = [], events = NO_EVENTS, sink = null;
  function clearEvents() { applied = []; events = NO_EVENTS; }
  function overBudget() {
    const size = pending.length + cues.length + ready.length;
    if (size <= maxQueued) return false;
    lost += size;
    store.reset(); pending = []; cues = []; ready = []; fast = []; blocked = true; clearEvents();
    return true; // Await Native's next base; never invent a fetch/replay path.
  }
  function reject(reason, count = 1) {
    store.reject(reason);
    lost += count + pending.length + cues.length + ready.length;
    store.reset(); pending = []; cues = []; ready = []; fast = []; blocked = true; clearEvents();
    return false;
  }
  function reset() {
    store.reset(); serverClock.reset();
    epoch = null; cid = null; ss = -1; blocked = true; self = null; fast = [];
    pending = []; cues = []; ready = []; renderedAt = -Infinity; lost = 0; clearEvents();
  }
  function ingest(frame, receivedAt = frame?.ts) {
    if (frame?.v !== 1 || frame.t !== 'sight' || !Number.isFinite(frame.ts)) return false;
    if (frame.k === 'base') {
      if (frame.ss !== 0 || !frame.self || !frame.map) return false;
      const reason = store.validate({ ...frame.self, e: 'in', at: frame.ts });
      if (reason) return reject(reason);
      if (epoch !== frame.epoch || cid !== frame.cid) {
        serverClock.reset(); renderedAt = -Infinity;
      }
      epoch = frame.epoch; cid = frame.cid; ss = 0; blocked = false;
      pending = [{ at: frame.ts, frame }]; self = frame.self.id; fast = [];
      cues = []; ready = [];
      // G8L-211 P1: a base names the map; its cells are asked for as it arrives, never by a frame (a frame does no network work; the
      // store's focus in a frame only moves the window over the same map).
      cells?.focus(frame.map, frame.self.x, frame.self.y);
    } else {
      if (blocked || frame.epoch !== epoch || frame.cid !== cid || frame.ss <= ss) return false;
      if (frame.ss !== ss + 1) { blocked = true; return false; }
      if (frame.k !== 'ev' && frame.k !== 'end') return false;
      if (frame.k === 'ev') {
        if (!Array.isArray(frame.ev)) return reject('invalid_events');
        if (frame.ev.some(event => event?.who)) frame = { ...frame, ev: frame.ev.flatMap(spread) };
        if (frame.ev.length + pending.length + cues.length + ready.length > maxQueued)
          return reject('queue_budget', frame.ev.length);
        for (const event of frame.ev) {
          const reason = store.validate(event);
          if (reason) return reject(reason);
        }
      }
      ss = frame.ss;
      if (frame.k === 'end') {
        store.reset(); pending = []; cues = []; ready = []; fast = []; blocked = true; clearEvents();
      } else {
        for (const event of frame.ev) (own(event) ? fast : pending).push({ at: event.at, event });
      }
    }
    serverClock.observe(frame.ts, receivedAt);
    if (overBudget()) return false;
    // Native lane order is authoritative; at gates presentation, never reorders state.
    return true;
  }
  function advance(localTime) {
    const at = Math.max(renderedAt, localTime - (serverClock.offset() ?? 0) - delayMs);
    renderedAt = at;
    // G8L-211 P1: Legacy's clocks for this frame (odin-rbl-adapter): Date.now() is localTime, Session.serverTick is at; each event plays at its own at.
    store.setTime(localTime, at);
    // G8L-211 odin-smooth: a base is applied as it arrives, not after the playback delay: it names the map, and Legacy starts its map load on the
    // packet, while the screen still changes (Renderer/MapRenderer.js:193-220). Every event after it keeps the delay.
    while (pending.length && (pending[0].frame || pending[0].at <= at)) {
      const item = pending.shift();
      if (item.frame) { store.base(item.frame); cues = []; ready = []; applied = []; }
      else {
        const required = store.cueBudget(item.event);
        if (required > maxQueued - pending.length - cues.length - ready.length) {
          reject(Number.isFinite(required) ? 'expansion_budget' : 'attack_div', Number.isFinite(required) ? required : 1);
          break;
        }
        cues.push(...applySightEvent(store, item.event));
        if (ONE_SHOT.has(item.event.e)) { if (applied.length < maxQueued) applied.push(item.event); else lost++; }
      }
      states?.apply(item.event, store, item.frame);
      sink?.(item.event, item.frame); // a base comes as (undefined, frame)
      if (overBudget()) break;
    }
    // Own walk on the live clock (no delay): its base has been applied by now (the loop above never leaves one waiting), the store and Legacy see it now.
    const live = localTime - (serverClock.offset() ?? NaN);
    if (fast.length && Number.isFinite(live)) {
      store.setTime(localTime, live);
      for (const { event } of fast.splice(0)) { applySightEvent(store, event); states?.apply(event, store); sink?.(event); }
      store.setTime(localTime, renderedAt); // back to this frame's clocks (renderedAt is at)
    }
    cues.sort((a, b) => a.t - b.t);
    while (cues.length && cues[0].t <= at) {
      const cue = cues.shift();
      // Carry the object identity, not just GID, through delayed hits.
      ready.push({ ...cue, t: cue.t + (serverClock.offset() ?? 0) + delayMs });
    }
    return at;
  }
  function due(localTime) {
    advance(localTime);
    const result = ready;
    ready = [];
    if (applied.length) { events = applied; applied = []; } else events = NO_EVENTS;
    return result;
  }
  function view(localTime) {
    const at = advance(localTime);
    return { map: store.map, selfId: store.selfId, at, entities: store.values(at),
      units: [...store.units.values()], recovery: store.recovery, blocked, lost, events,
      diagnostics: { ...store.diagnostics } };
  }
  // listen(fn): the one per-event sink (null to stop); a closed eye resets the timeline and its owner drops the sink.
  const listen = fn => { sink = typeof fn === 'function' ? fn : null; };
  // blocked(): waiting for a base (a hole in ss, a refused frame, an end)
  return { ingest, advance, due, view, reset, listen, store, blocked: () => blocked, offset: () => serverClock.offset() };
}

// M51: the picture's eye is open only while Native's pushed state says eye.on === true (notify `eye`,
// clif/persistent_agent_notify.cpp). A click, a request or a CONFIRMED receipt never opens it, and a
// rejected/failed odin_eye result leaves it exactly as Native last pushed. Closing releases the lane.
export const CLOSED_VIEW = Object.freeze({ open: false, map: null, selfId: null, entities: Object.freeze([]),
  units: Object.freeze([]), recovery: null, blocked: true, lost: 0 });
const NO_CUES = Object.freeze([]);
export function createSightSession({ timeline = createTimeline(), onChange } = {}) {
  let open = false, destroyed = false, ignored = 0, nativeLost = 0, lostEpoch = null;
  const result = { rejected: 0, lastReason: null };
  function setOpen(on) {
    if (open === on) return;
    open = on;
    if (!on) { nativeLost = 0; lostEpoch = null; timeline.reset(); } // stop consuming and release entities, units and queued cues
    onChange?.(open);
  }
  return {
    // Native push: state full/delta `f.eye` is {on:boolean}; absent key means unchanged, anything else is shut.
    applyState(state) {
      if (!destroyed && state && typeof state === 'object' && Object.hasOwn(state, 'eye')) setOpen(state.eye?.on === true);
      return open;
    },
    // odin_eye command result: only a diagnostic; the display is never derived from the command outcome.
    // Rule A1: classify with commandOutcome. The reason text is reasonCode, or unknown when it is absent.
    applyResult(receipt) {
      if (receipt?.action !== 'odin_eye' || commandOutcome(receipt) === 'CONFIRMED') return open;
      result.rejected++; result.lastReason = receipt.reasonCode ?? 'unknown';
      return open;
    },
    ingest(frame, receivedAt) {
      if (!open || destroyed) { ignored++; return false; }
      if (typeof frame?.epoch === 'string' && frame.epoch !== lostEpoch) { lostEpoch = frame.epoch; nativeLost = 0; } // a new Native epoch restarts the counter
      if (Number.isSafeInteger(frame?.lost) && frame.lost > nativeLost) nativeLost = frame.lost;
      return timeline.ingest(frame, receivedAt);
    },
    view: localTime => open ? { ...timeline.view(localTime), open: true, nativeLost } : CLOSED_VIEW,
    due: localTime => open ? timeline.due(localTime) : NO_CUES,
    isOpen: () => open,
    diagnostics: () => ({ ignored, result: { ...result } }),
    destroy() { destroyed = true; setOpen(false); },
    timeline,
  };
}
