// G8L-211 TT: the REAL browser-side modules (state-delta.js, state-apply.js, app.js mergeDashboardState) in a node:vm realm,
// behind the small interface the checks use. No DOM, no timers of its own: setTimeout is a virtual clock (advance(ms) runs what
// is due) and fetch records every call, so "0 reads after a result" is counted, not slept. Mutation hooks replace text of the
// real sources in memory only (a repo file is never touched).
import vm from 'node:vm';
import { readRepo, between } from './dashboard-slice.mjs';
import {loadDashboardCore} from '../load-dashboard-core.mjs';
import { playerPageSource } from '../player-page-source.mjs';

export const STATE_DELTA_FILE = 'ops/ro-stack/dashboard/state-delta.js';
export const STATE_APPLY_FILE = 'ops/ro-stack/dashboard/state-apply.js';
const APP_FILE = 'ops/ro-stack/dashboard/app.js';
export const mutateText = (source, from, to) => {
  if (!source.includes(from)) throw new Error(`ANCHOR:mutation ${from.slice(0, 60)}`);
  return source.replace(from, to);
};
const slot = (i, id, n, extra = {}) => ({ i, id, n, eq: 0, ...extra });
export const CID = 7;

// scripts/test-g211-w6a-state-apply.mjs startState(): the page's model after entry (REST body, then the Native full).
export function startBody() {
  return {
    account: { id: 2000102 }, character: { charId: CID, name: 'Tester', classId: 4, baseLevel: 30, jobLevel: 20,
      str: 10, agi: 20, vit: 5, int: 30, dex: 15, luk: 1, statusPoint: 12, skillPoint: 3, zeny: 5000, map: 'prontera', x: 150, y: 180 },
    derived: { hp: 400, maxHp: 500, sp: 80, maxSp: 100, weight: 120, maxWeight: 2000, attack: 50, def: 10 },
    world: { online: 51 }, items: Array.from({ length: 5 }, (_, k) => ({ itemId: 909 + k, amount: k + 1 })),
    inventory: [{ inventoryIndex: 5, itemId: 1750, amount: 200, itemType: 10, equipped: true }], equipment: [],
  };
}
export const startFull = () => ({ phase: 'IDLE', hp: [400, 500], sp: [80, 100], zeny: 5000, weight: [120, 2000], map: 'prontera', x: 150, y: 180,
  stats: { str: 10, agi: 20, vit: 5, int: 30, dex: 15, luk: 1, points: 12 },
  inv: { gen: 1, d: [slot(0, 501, 300), slot(1, 502, 40), slot(2, 1201, 1, { eq: 2 }), slot(3, 2301, 1, { eq: 16 }), slot(4, 909, 7),
    slot(5, 1750, 200, { eq: 32768 })] },
  equip: [[2, 1201, 0], [16, 2301, 4], [64, 2401, 0]] });

export function createRealPage({ mutateDelta = s => s, mutateApply = s => s, text = null, afterDeliver = null, extraDirty = [], reasonText = () => undefined } = {}) {
  let now = 0, timerId = 0;
  const timers = new Map(), fetchLog = [];
  const quiet = { log() {}, info() {}, warn() {}, error() {} };
  const ctx = vm.createContext({
    console: quiet, structuredClone,
    setTimeout: (fn, ms = 0) => { timers.set(++timerId, { fn, at: now + ms }); return timerId; },
    clearTimeout: id => { timers.delete(id); },
    fetch: (url, init = {}) => { fetchLog.push({ url: String(url), method: String(init.method ?? 'GET').toUpperCase() }); return Promise.resolve({ ok: true, json: async () => ({}) }); },
  });
  vm.runInContext(readRepo('ops/ro-stack/dashboard/skill-family.js'), ctx);
  vm.runInContext(mutateDelta(readRepo(STATE_DELTA_FILE)), ctx);
  loadDashboardCore({files: ['state-delta-view'], autoRequires: false, context: ctx});
  vm.runInContext(mutateApply(readRepo(STATE_APPLY_FILE)), ctx);
  const app = playerPageSource().replaceAll('\r\n', '\n');
  vm.runInContext(`const mapNames = {};\n${between(app, 'const characterBaseStatKeys', 'function characterCommandMeta(')}\nglobalThis.mergeDashboardState = mergeDashboardState;`, ctx);
  const { StateDelta, StateApply } = ctx;
  const bus = StateDelta.createCommandBus({ setTimer: ctx.setTimeout, clearTimer: ctx.clearTimeout, now: () => now });
  let state = ctx.mergeDashboardState(null, startBody(), 'state'), frameSeq = 1, applied;
  const client = StateDelta.createDeltaClient({getState: () => state, reconnect() {}, fullState() {}, apply(incoming) {
    applied = incoming; state = ctx.mergeDashboardState(state, incoming, 'delta');
    StateDelta.removePaths(state, incoming.removed);
  }});
  client.handle('full', {cid: CID, epoch: 'e1', seq: frameSeq, f: startFull()});
  const counts = new Map();
  return {
    ctx, StateDelta, StateApply, fetchLog, bus,
    get state() { return state; },
    // One command row as the browser receives it from the relay: the bus decides (B2 repeat, B5/B6 rank).
    deliver(command) {
      // One persistent observer per id, registered before the first row: it is called once per row the bus accepts.
      if (!counts.has(command.commandId)) {
        counts.set(command.commandId, 0);
        void bus.wait(command.commandId, { timeoutMs: null, until: () => false, onUpdate: () => counts.set(command.commandId, counts.get(command.commandId) + 1) });
      }
      const accepted = bus.deliver({ command });
      afterDeliver?.({ ctx, command, page: this });
      return { accepted, notifications: counts.get(command.commandId) };
    },
    notificationsFor: id => counts.get(id) ?? 0,
    outcome: command => bus.outcome(command),
    // One Native delta through the real project -> mergeDashboardState -> dirtyCells; the model moves forward.
    applyDelta(f, { target = {}, command = null, event = null } = {}) {
      const before = state; applied = null;
      client.handle(event?.type ?? 'delta', event ?? {cid: CID, epoch: 'e1', seq: ++frameSeq, f});
      const incoming = applied ?? {partial: true};
      let dirty = StateApply.dirtyCells(incoming, before, state, {});
      if (command) dirty = dirty === StateApply.ALL ? dirty : new Set([...dirty, ...StateApply.commandCells(command, target)]);
      if (dirty !== StateApply.ALL && extraDirty.length) dirty = new Set([...dirty, ...extraDirty]);
      return { dirty, incoming };
    },
    commandCells: (command, target) => StateApply.commandCells(command, target),
    // What the player reads for a command row.
    text(command) {
      if (text) return text(command, this);
      const outcome = bus.outcome(command);
      if (outcome === 'UNCERTAIN') return StateDelta.COMMAND_OUTCOME_TEXT.UNCERTAIN;
      if (outcome === 'UNKNOWN_CLOSED') return StateDelta.COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED;
      if (outcome === 'REJECTED') return reasonText(command.reasonCode) ?? StateDelta.automationReasonText(command.reasonCode);
      return '';
    },
    advance(ms) {
      now += ms;
      for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.fn(); }
    },
  };
}
