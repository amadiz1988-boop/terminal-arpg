import {EventEmitter} from 'node:events';
import net from 'node:net';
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
  subscribe(id, token = null) { this.subs.add(id); this.tokens.set(id, token); this.calls.push(['SUB', id, token]); }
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

// Reference model of the Native notify hub (src/map/persistent_agent_notify{,_tcp}.hpp, Native b6087199), checked
// against the recorded Native transcript by scripts/test-g211-t0-protocol-parity.mjs.
// - Owner = connection + token. SUB always takes over and sends TAKEN <cid> <old token> to the previous view (a second
//   connection with the same token included). RESUME (wire only; the Web transport sends SUB) never takes a live owner:
//   the requester gets TAKEN <cid> <its token>. UNSUB only releases (this connection, token); closing releases all.
// - Owning gives a full (gone NOT_RESIDENT for a character that is not resident), the bag detail as delta(s) r=SUB
//   after a full whose inv carries d:[], then a combat base. Owner SNAP gets a full r=SNAP_REQUEST (+ bag detail).
// - Deltas, teleport fulls (r=MAP) and the logout sequence (gone NOT_RESIDENT, delta RELEASED, gone FORGET) go to
//   the owner only. PING gets PONG. Malformed lines are ignored. A frame is capped at 1200 bytes (largest values null).
// - Seq rises per character over full/delta/gone. Frames this model always sent (SUB full, pushed delta) keep the
//   short full()/delta() envelope (no aid; full has no u; r sub/X), reviewed as acceptable in T0.
export const MAX_FRAME_BYTES = 1200;
const BAG_CHUNK_BYTES = 700;
const validToken = (token) => /^[A-Za-z0-9._:-]{1,64}$/.test(token ?? '');
const parseCid = (text) => (/^\d{1,10}$/.test(text ?? '') && Number(text) >= 1 && Number(text) <= 0xFFFFFFFF ? Number(text) : null);
const decimalSeq = (text) => /^(0|[1-9]\d{0,19})$/.test(text) && (text.length < 20 || text <= '18446744073709551615');
const bytes = (frame) => Buffer.byteLength(JSON.stringify(frame));
export class FakeHub {
  constructor({ epoch = 'e1', f = {}, aid = 2000001, nonResident = [], clock = Date.now } = {}) {
    Object.assign(this, { epoch, f, aid, clock });
    this.nearView = null; // I-35: no NEARBY until setNear (an older Native sends no near)
    this.nearSent = new Map(); // cid -> NearDiff (k, sent m/p, u, lost)
    this.nearBatchBytes = 700;
    this.nonResident = new Set(nonResident);
    this.seqs = new Map(); // cid -> last seq
    this.holders = new Map(); // cid -> { token, conn }
    this.conns = new Set();
    this.received = []; // every wire line the hub parsed
  }
  connect() {
    const conn = new FakeHubTransport(this);
    this.conns.add(conn);
    return conn;
  }
  resident(cid) { return !this.nonResident.has(cid); }
  nextSeq(cid) { const seq = (this.seqs.get(cid) ?? 0) + 1; this.seqs.set(cid, seq); return seq; }
  native(t, cid, r, f) { return { v: 1, t, cid, aid: this.aid, epoch: this.epoch, seq: this.nextSeq(cid), ts: this.clock(), u: 'imm', r, f }; }
  gone(cid, r) { return { v: 1, t: 'gone', cid, epoch: this.epoch, seq: this.nextSeq(cid), ts: this.clock(), u: 'imm', r, f: {} }; }
  combatBase(cid) { return { v: 1, t: 'combat', cid, aid: this.resident(cid) ? this.aid : 0, epoch: this.epoch, k: 'base', cs: 0, replay: 0, older: 0, ts: this.clock() }; }
  // Native publish: the owner's connection only; no owner, no frame.
  send(cid, frame) {
    const holder = this.holders.get(cid);
    if (holder?.conn.online) holder.conn.deliver(frame);
    return frame;
  }
  cap(frame) {
    while (bytes(frame) > MAX_FRAME_BYTES) {
      const [key, size] = Object.entries(frame.f).map(([k, v]) => [k, JSON.stringify(v).length]).reduce((a, b) => (b[1] > a[1] ? b : a), [null, 4]);
      if (!key || size <= 4) break;
      frame.f[key] = null;
    }
    return frame;
  }
  stateFor(bag, cid) {
    const f = { ...this.f };
    if (f.inv) f.inv = bag ? { gen: f.inv.gen, n: f.inv.n, d: [] } : { gen: f.inv.gen, n: f.inv.n };
    if (this.nearView && cid !== undefined) f.near = this.nearReset(cid);
    return f;
  }
  // I-35 NEARBY (nearby DESIGN v4 §3.1, Native NearDiff): setNear(view) is what the owner's sample sees,
  // {u, lost, m:[[id,mobId,x,y,eng]], p:[[cid,x,y,name,fl]]}. Every full resets the diff (no matter the reason): the full
  // carries {k,r:1,u[,lost]} and the entities follow as continuation deltas; after that only what changed is sent, a player
  // that only moved as [cid,x,y]. Each batch value is at most nearBatchBytes (Native nearby_value_bytes).
  nearReset(cid) {
    const view = this.nearView, k = (this.nearSent.get(cid)?.k ?? 0) + 1;
    this.nearSent.set(cid, { k, m: new Map(), p: new Map(), u: view.u ?? 0, lost: view.lost ?? 0 });
    return { k, r: 1, u: view.u ?? 0, ...(view.lost > 0 ? { lost: view.lost } : {}) };
  }
  nearDetail(cid, r) {
    const st = this.nearSent.get(cid), view = this.nearView;
    if (!st || !view || !this.holders.has(cid) || !this.resident(cid)) return [];
    const viewM = new Map(view.m.map((t) => [t[0], t])), viewP = new Map(view.p.map((t) => [t[0], t]));
    const items = [];
    for (const id of st.m.keys()) if (!viewM.has(id)) items.push(['dm', id]);
    for (const id of st.p.keys()) if (!viewP.has(id)) items.push(['dp', id]);
    for (const t of view.m) if (JSON.stringify(st.m.get(t[0])) !== JSON.stringify(t)) items.push(['m', t]);
    for (const t of view.p) {
      const old = st.p.get(t[0]);
      if (JSON.stringify(old) === JSON.stringify(t)) continue;
      items.push(['p', old && old[3] === t[3] && old[4] === t[4] ? t.slice(0, 3) : t, t]);
    }
    const head = {};
    if ((view.u ?? 0) !== st.u) head.u = st.u = view.u ?? 0;
    if ((view.lost ?? 0) !== st.lost) head.lost = st.lost = view.lost ?? 0;
    const batches = [];
    let batch = { ...head };
    const fits = (next) => JSON.stringify({ k: st.k + 1, ...next }).length <= this.nearBatchBytes;
    for (const [key, value] of items) {
      const next = { ...batch, [key]: [...(batch[key] ?? []), value] };
      if (!fits(next) && Object.keys(batch).length) { batches.push(batch); batch = { [key]: [value] }; } else batch = next;
    }
    if (Object.keys(batch).length) batches.push(batch);
    for (const [key, value, t] of items) {
      if (key === 'dm') st.m.delete(value); else if (key === 'dp') st.p.delete(value);
      else if (key === 'm') st.m.set(value[0], value); else st.p.set(t[0], t);
    }
    return batches.map((near) => this.send(cid, this.native('delta', cid, r, { near: { k: (st.k += 1), ...near } })));
  }
  // The owner's sample sees a new view: only the changes go out (no frame when nothing changed).
  setNear(cid, view) {
    this.nearView = view;
    return this.nearDetail(cid, 'NEAR');
  }
  bagDetail(cid, r) {
    const inv = this.f.inv;
    if (!inv?.d?.length) return;
    let chunk = [];
    const flush = () => { if (chunk.length) this.send(cid, this.native('delta', cid, r, { inv: { gen: inv.gen, n: inv.n, d: chunk } })); chunk = []; };
    for (const item of inv.d) { if (chunk.length && JSON.stringify([...chunk, item]).length > BAG_CHUNK_BYTES) flush(); chunk.push(item); }
    flush();
  }
  // OWNED (SUB/RESUME) or owner SNAP: a fresh baseline for the owner.
  rebaseline(cid, why) {
    if (!this.resident(cid)) this.send(cid, this.gone(cid, 'NOT_RESIDENT'));
    else {
      const f = this.stateFor(true, cid);
      this.send(cid, this.cap(why === 'SUB' ? { ...full(this.nextSeq(cid), f, this.epoch, cid), ts: this.clock() } : this.native('full', cid, why, f)));
      this.bagDetail(cid, why);
      this.nearDetail(cid, why);
    }
    if (why === 'SUB') this.send(cid, this.combatBase(cid));
  }
  own(conn, cid, token) {
    const prev = this.holders.get(cid);
    this.holders.set(cid, { token, conn });
    if (prev && (prev.conn !== conn || prev.token !== token) && prev.conn.online) prev.conn.control(`TAKEN ${cid} ${prev.token}`);
    this.rebaseline(cid, 'SUB');
  }
  // A state change: deltas for the owner, each at most 1200 bytes (a value too big alone is sent as null).
  push(cid, f) {
    this.f = { ...this.f, ...f };
    if (!this.holders.has(cid) || !this.resident(cid)) return [];
    const fits = (fields) => bytes(delta(Number.MAX_SAFE_INTEGER, fields, this.epoch, cid)) + 8 <= MAX_FRAME_BYTES;
    const chunks = [{}];
    for (const [key, value] of Object.entries(f)) {
      const v = fits({ [key]: value }) ? value : null;
      if (!fits({ ...chunks.at(-1), [key]: v })) chunks.push({});
      chunks.at(-1)[key] = v;
    }
    return chunks.filter((c) => Object.keys(c).length).map((c) => this.send(cid, { ...delta(this.nextSeq(cid), c, this.epoch, cid), ts: this.clock() }));
  }
  // pc_setpos (warp, @jump): a full r=MAP whose inv has no d (the viewer already holds the bag).
  teleport(cid, f) {
    this.f = { ...this.f, ...f };
    if (!this.holders.has(cid) || !this.resident(cid)) return null;
    const frame = this.send(cid, this.cap(this.native('full', cid, 'MAP', this.stateFor(false, cid))));
    this.nearDetail(cid, 'MAP');
    return frame;
  }
  // Logout: the owner gets gone NOT_RESIDENT, the closing PHASE delta r=RELEASED, then gone FORGET.
  unload(cid, phase = {}) {
    if (!this.resident(cid)) return;
    this.nonResident.add(cid);
    if (!this.holders.has(cid)) return;
    const s = this.f;
    this.send(cid, this.gone(cid, 'NOT_RESIDENT'));
    this.send(cid, this.native('delta', cid, 'RELEASED', { mode: s.mode ?? 'IDLE', own: s.own ?? 'SERVER_AGENT', owner: s.owner ?? 'SERVER_AGENT', phase: 'IDLE', resident: false, rev: s.rev ?? 1, rstate: s.rstate ?? 'IDLE', ...phase }));
    this.send(cid, this.gone(cid, 'FORGET'));
  }
  // The character becomes resident (login, map-server back): the owner gets a full without asking, then the bag detail
  // ("waits for the next full, which Native sends once it is resident again"). r is the mark reason; not modelled.
  load(cid) {
    if (this.resident(cid)) return null;
    this.nonResident.delete(cid);
    if (!this.holders.has(cid)) return null;
    const frame = this.send(cid, this.cap(this.native('full', cid, 'LOAD', this.stateFor(true, cid))));
    this.bagDetail(cid, 'LOAD');
    this.nearDetail(cid, 'LOAD');
    return frame;
  }
  release(conn) {
    conn.online = false;
    for (const [cid, holder] of this.holders) if (holder.conn === conn) this.holders.delete(cid);
    this.conns.delete(conn);
  }
}
// One hub connection. Wire side: receiveLine() is the Native line parser, onWire() sees every line sent back.
// Transport side: the PaNotifyRelay API, putting on the wire what the Web TcpHubTransport sends (resume -> SUB).
export class FakeHubTransport extends FakeTransport {
  constructor(hub) { super(); this.hub = hub; this.online = true; this.wireListeners = []; }
  onWire(fn) { this.wireListeners.push(fn); }
  write(line) { for (const fn of this.wireListeners) fn(line); }
  deliver(frame) { this.write(JSON.stringify(frame)); this.emit(frame); }
  control(line) {
    this.write(line);
    const taken = /^TAKEN (\d+) (\S+)$/.exec(line);
    if (taken) this.taken(Number(taken[1]), taken[2]);
  }
  receiveLine(raw) {
    if (!this.online) return;
    this.hub.received.push(raw);
    const words = raw.replace(/[\r ]+$/, '').split(' ');
    const [verb, , token] = words, cid = parseCid(words[1]), holder = cid ? this.hub.holders.get(cid) : null;
    if (words.length === 1 && verb === 'PING') this.write('PONG');
    else if (verb === 'SUB' && words.length === 3 && cid && validToken(token)) this.hub.own(this, cid, token);
    else if (verb === 'RESUME' && (words.length === 3 || (words.length === 4 && decimalSeq(words[3]))) && cid && validToken(token)) {
      if (holder && (holder.conn !== this || holder.token !== token)) this.control(`TAKEN ${cid} ${token}`);
      else this.hub.own(this, cid, token);
    } else if (verb === 'UNSUB' && words.length === 3 && cid && validToken(token)) {
      if (holder?.conn === this && holder.token === token) this.hub.holders.delete(cid);
    } else if (verb === 'SNAP' && words.length === 2 && cid && holder?.conn === this) this.hub.rebaseline(cid, 'SNAP_REQUEST');
  }
  subscribe(cid, token = null, resume = false) {
    super.subscribe(cid, token, resume);
    this.receiveLine(token ? `SUB ${cid} ${token}` : `SUB ${cid}`);
  }
  unsubscribe(cid, token = null) {
    if (!this.subs.has(cid)) return;
    const held = this.tokens.get(cid);
    super.unsubscribe(cid, token);
    const which = token ?? held;
    this.receiveLine(which ? `UNSUB ${cid} ${which}` : `UNSUB ${cid}`);
  }
  requestSnapshot(cid) {
    super.requestSnapshot(cid);
    if (!this.online) return false;
    this.receiveLine(`SNAP ${cid}`);
    return true;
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

// Loopback TCP server speaking the Native line protocol for a FakeHub (one hub connection per socket).
export async function serveFakeHubWire(hub, { maxLineBytes = 256 } = {}) {
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.setEncoding('utf8');
    socket.setNoDelay(true);
    const conn = hub.connect();
    conn.onWire((line) => { if (!socket.destroyed) socket.write(line + '\n'); });
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk;
      for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
        if (i > maxLineBytes) { socket.destroy(); return; }
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 1);
        conn.receiveLine(line);
      }
      if (buffer.length > maxLineBytes) socket.destroy();
    });
    socket.on('close', () => { sockets.delete(socket); hub.release(conn); });
    socket.on('error', () => {});
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return Object.assign(server, { sockets });
}

// In-memory socket factory for TcpHubTransport({ connect }): the real Web transport against a FakeHub, no TCP.
export function fakeHubConnector(hub) {
  return () => {
    const conn = hub.connect();
    const socket = Object.assign(new EventEmitter(), {
      destroyed: false, setEncoding() {}, setNoDelay() {},
      write(text) { for (const line of String(text).split('\n')) if (line) conn.receiveLine(line); return true; },
      destroy() { if (this.destroyed) return; this.destroyed = true; hub.release(conn); queueMicrotask(() => this.emit('close')); },
    });
    conn.onWire((line) => queueMicrotask(() => { if (!socket.destroyed) socket.emit('data', line + '\n'); }));
    queueMicrotask(() => socket.emit('connect'));
    return socket;
  };
}

// Use the real push relay for queue/admission fixtures that previously exercised
// the removed non-delta adapter. Each subscription gets a Native baseline.
export function nativeTestRelay() {
  const relay = new PaNotifyRelay({transport: new FakeHub().connect()});
  relay.transport.up(true);
  return relay;
}
