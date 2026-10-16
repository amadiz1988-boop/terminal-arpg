import {PaNotifyRelay} from '../ops/ro-stack/pa-notify-relay.mjs';
// G8L-211: shared fixtures for the notify relay / broker tests.
let actionSerial = 0;
// A result hint has no read budget of its own. Model an explicit queued action
// before exercising its one result read in latency/concurrency fixtures.
export function wakeForAction(broker, characterId) {
  broker.expectWake(characterId, `fixture-action-${++actionSerial}`);
  broker.wake({ characterId });
}
export class FakeTransport {
  constructor() {
    this.subs = new Set();
    this.tokens = new Map();
    this.calls = [];
    this.snapshots = [];
    this.metrics = { reconnects: 0 };
    this.listeners = [];
    this.stateListeners = [];
    this.takenListeners = [];
  }
  onEvent(fn) { this.listeners.push(fn); }
  onState(fn) { this.stateListeners.push(fn); }
  onTaken(fn) { this.takenListeners.push(fn); }
  subscribe(id, token = null, resume = false) { this.subs.add(id); this.tokens.set(id, token); this.calls.push([resume ? 'RESUME' : 'SUB', id, token]); }
  unsubscribe(id, token = null) { this.subs.delete(id); this.tokens.delete(id); this.calls.push(['UNSUB', id, token]); }
  drop(id) { this.subs.delete(id); this.tokens.delete(id); }
  requestSnapshot(id) { this.snapshots.push(id); return true; }
  stop() {}
  emit(event) { for (const fn of this.listeners) fn(event); }
  taken(cid, token) { for (const fn of this.takenListeners) fn({ cid, token }); }
  up(value = true) { for (const fn of this.stateListeners) fn(value); }
}
export const full = (seq, f = {}, epoch = 'e1', cid = 7) => ({ v: 1, t: 'full', cid, epoch, seq, ts: 1, r: 'sub', f: { phase: 'AUTO_FARM', hp: [10, 10], ...f } });
export const delta = (seq, f = {}, epoch = 'e1', cid = 7) => ({ v: 1, t: 'delta', cid, epoch, seq, ts: 1, u: 'imm', r: 'X', f });

// Reference behaviour of the Native hub for the single-connection rule (docs/g211/notify-wire-protocol.md):
// SUB takes the character over and sends TAKEN to the previous holder's connection; RESUME claims it only
// while it is free or already ours (otherwise TAKEN to the requester); UNSUB only releases the named token;
// a closed connection releases what it held. Every SUB/RESUME that is granted is answered with a full.
export class FakeHub {
  constructor({ epoch = 'e1', f = {} } = {}) {
    this.epoch = epoch;
    this.f = f;
    this.seq = 0;
    this.holders = new Map(); // cid -> { token, conn }
    this.conns = new Set();
  }
  connect() {
    const conn = new FakeHubTransport(this);
    this.conns.add(conn);
    return conn;
  }
  fullFor(cid) { this.seq += 1; return full(this.seq, this.f, this.epoch, cid); }
  push(cid, f) {
    this.seq += 1;
    this.f = { ...this.f, ...f };
    for (const conn of this.conns) if (conn.online && conn.subs.has(cid)) conn.emit(delta(this.seq, f, this.epoch, cid));
  }
}
export class FakeHubTransport extends FakeTransport {
  constructor(hub) { super(); this.hub = hub; this.online = true; }
  subscribe(cid, token = null, resume = false) {
    super.subscribe(cid, token, resume);
    if (!this.online) return;
    const holder = this.hub.holders.get(cid);
    if (resume && holder && holder.token !== token) { this.taken(cid, token); return; }
    if (!resume && holder && holder.token !== token) holder.conn.taken(cid, holder.token);
    this.hub.holders.set(cid, { token, conn: this });
    this.emit(this.hub.fullFor(cid));
  }
  unsubscribe(cid, token = null) {
    super.unsubscribe(cid, token);
    const holder = this.hub.holders.get(cid);
    if (this.online && holder && holder.conn === this && holder.token === token) this.hub.holders.delete(cid);
  }
  disconnect() {
    this.online = false;
    for (const [cid, holder] of this.hub.holders) if (holder.conn === this) this.hub.holders.delete(cid);
    for (const fn of this.stateListeners) fn(false);
  }
  reconnect() {
    this.online = true;
    for (const fn of this.stateListeners) fn(true);
    for (const [cid, token] of this.tokens) this.subscribe(cid, token, true);
  }
}

// Use the real push relay for queue/admission fixtures that previously exercised
// the removed non-delta adapter. Each subscription gets a Native baseline.
export function nativeTestRelay() {
  const relay = new PaNotifyRelay({transport: new FakeHub().connect()});
  relay.transport.up(true);
  return relay;
}
