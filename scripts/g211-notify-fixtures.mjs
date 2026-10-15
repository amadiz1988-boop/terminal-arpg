// G8L-211: shared fixtures for the notify relay / broker tests.
export class FakeTransport {
  constructor() {
    this.subs = new Set();
    this.snapshots = [];
    this.metrics = { reconnects: 0 };
    this.listeners = [];
    this.stateListeners = [];
  }
  onEvent(fn) { this.listeners.push(fn); }
  onState(fn) { this.stateListeners.push(fn); }
  subscribe(id) { this.subs.add(id); }
  unsubscribe(id) { this.subs.delete(id); }
  requestSnapshot(id) { this.snapshots.push(id); return true; }
  stop() {}
  emit(event) { for (const fn of this.listeners) fn(event); }
  up(value = true) { for (const fn of this.stateListeners) fn(value); }
}
export const full = (seq, f = {}, epoch = 'e1', cid = 7) => ({ v: 1, t: 'full', cid, epoch, seq, ts: 1, r: 'sub', f: { phase: 'AUTO_FARM', hp: [10, 10], ...f } });
export const delta = (seq, f = {}, epoch = 'e1', cid = 7) => ({ v: 1, t: 'delta', cid, epoch, seq, ts: 1, u: 'imm', r: 'X', f });
