import { assertHandlerNativeWaitAllowed } from './persistent-agent/handler-native-wait-context.mjs';
// G8L-211: Web side of the Native active-notify channel. Native (map-server) is
// the subscription hub; this node subscribes per character that has a live SSE
// viewer and mirrors the ordered plain-JSON stream. Wire format:
// docs/g211/notify-wire-protocol.md. The transport is an interface
// (start/stop/subscribe/unsubscribe/requestSnapshot/onEvent/onState) so Redis can replace TCP.
// G8L-211 P0 (W-P0b): the relay stays thin. It never retries a REJECT (the page's gated reconnect does), forgets its reconnect backoff
// only after a connection stayed up for stableMs, and re-SUBs after a reconnect through a window of unanswered lines.
import { connect as netConnect } from 'node:net';

export const WIRE_EVENT_PREFIX = 'PA_EVT_V1 ';
const MAX_LINE_BYTES = 64 * 1024;

const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);
// R1 (指令結果推送合約 v0.4 §2.4): a command frame is not part of the state mirror, so awaitingFull/gone/epoch do not
// apply; only its shape is checked. commandSource: web (W2 pushes, Native frames dropped) | both | native.
export const COMMAND_SOURCES = Object.freeze(['web', 'both', 'native']);
const COMMAND_STATUSES = new Set(['ACCEPTED', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'FAILED']);
const COMMAND_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const validCommandFrame = (event, cid) => event.v === 1 && isObject(event.command) && event.command.charId === cid &&
  COMMAND_ID.test(event.command.commandId ?? '') && COMMAND_STATUSES.has(event.command.status) && Buffer.byteLength(JSON.stringify(event)) <= 4096;

// G8L-211 P-GACHA-PUSH: Native N1 hint "a gacha snapshot was written". Exactly these fields, nothing larger (no snapshot body: the
// page reads /api/gacha itself and cross-checks it). rev/gen/ts are non-negative integers, lost (hints Native could not send) a
// positive one. Anything else is dropped and counted.
const GACHA_HINT_KEYS = new Set(['v', 't', 'cid', 'epoch', 'serviceKind', 'rev', 'gen', 'ts', 'lost']);
const uint = (n) => Number.isSafeInteger(n) && n >= 0;
export const validGachaHint = (event) => Object.keys(event).every((key) => GACHA_HINT_KEYS.has(key)) &&
  uint(event.rev) && uint(event.gen) && uint(event.ts) && (event.lost === undefined || (Number.isSafeInteger(event.lost) && event.lost >= 1));

// Inventory d contains changed slots, each the whole slot (Native item_json: i/id/n always, other fields absent = 0),
// so a slot replaces the mirrored one; other objects merge one level and scalars/arrays replace.
export function mergeFields(base, patch) {
  const result = { ...(base ?? {}) };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (key === 'inv' && Array.isArray(value?.d)) {
      const slots = new Map((result.inv?.d ?? []).map(item => [item.i ?? item.inventoryIndex, item]));
      for (const item of value.d) {
        const slot = item.i ?? item.inventoryIndex;
        if ((item.n ?? item.amount) === 0) slots.delete(slot);
        else slots.set(slot, item);
      }
      result.inv = { ...result.inv, ...value, d: [...slots.values()] };
    } else result[key] = isObject(value) && isObject(result[key]) ? { ...result[key], ...value } : value;
  }
  return result;
}

const subLine = (verb, characterId, token) => (token ? `${verb} ${characterId} ${token}` : `${verb} ${characterId}`);

export class TcpHubTransport {
  constructor({
    host = '127.0.0.1', port, connect = netConnect, random = Math.random,
    setTimer = setTimeout, clearTimer = clearTimeout, baseDelayMs = 500, maxDelayMs = 30_000,
    clock = Date.now, setTicker = setInterval, clearTicker = clearInterval, pingMs = 5_000, silenceMs = 15_000,
    stableMs = 10_000, subWindow = 256,
  }) {
    Object.assign(this, { host, port, connect, random, setTimer, clearTimer, baseDelayMs, maxDelayMs, clock, setTicker, clearTicker, pingMs, silenceMs, stableMs, subWindow });
    this.ticker = null;
    this.lastRxAt = 0;
    this.subscriptions = new Map(); // characterId -> token, confirmed ownership and last applied seq
    this.eventListeners = new Set();
    this.stateListeners = new Set();
    this.takenListeners = new Set();
    this.rejectListeners = new Set();
    this.socket = null;
    this.connected = false;
    this.attempt = 0;
    this.connectedAt = 0;
    this.timer = null;
    this.stopped = true;
    this.buffer = '';
    this.blocked = false;
    this.pending = new Map();
    this.pendingBytes = 0;
    // Re-SUB pacing after a (re)connect: ids still to send, and the SUBs sent but not answered yet (id -> time sent).
    this.resubQueue = new Set();
    this.inFlight = new Map();
    this.metrics = { reconnects: 0, connects: 0, badLines: 0, pings: 0, silenceResets: 0, subTimeouts: 0 };
  }

  onEvent(listener) {
    assertHandlerNativeWaitAllowed('TcpHubTransport.onEvent');
    this.eventListeners.add(listener);
  }
  onState(listener) { this.stateListeners.add(listener); }
  onTaken(listener) { this.takenListeners.add(listener); }
  onReject(listener) { this.rejectListeners.add(listener); }

  // Nothing is opened until the first subscription: idle cost is zero.
  start() { this.stopped = false; if (this.subscriptions.size) this.open(); }

  stop() {
    this.stopped = true;
    this.clearReconnect();
    this.destroySocket();
  }

  // Resume is a Web intent; the current Native parser only accepts SUB on the wire.
  subscribe(characterId, token = null, resume = false, lastSeq = null) {
    const entry = { token, established: resume, seq: lastSeq, sent: false };
    this.subscriptions.set(characterId, entry);
    // A SUB the user just caused is never queued; it counts in the window like the re-SUBs.
    if (this.connected) { this.resubQueue.delete(characterId); this.send(this.subscriptionLine(characterId, entry)); this.inFlight.set(characterId, this.clock()); }
    else if (!this.stopped) this.open();
  }

  unsubscribe(characterId, token = null) {
    if (!this.subscriptions.has(characterId)) return;
    const held = this.subscriptions.get(characterId).token;
    this.subscriptions.delete(characterId);
    this.forgetSub(characterId);
    if (this.connected) this.send(subLine('UNSUB', characterId, token ?? held));
    if (!this.subscriptions.size) { this.clearReconnect(); this.destroySocket(); this.attempt = 0; }
    else this.pumpSubs();
  }

  // The hub already moved on (TAKEN): forget the subscription without telling it.
  drop(characterId) {
    for (const key of ['OWNER:', 'SNAP:']) {
      const pending = this.pending.get(key + characterId);
      if (pending) { this.pendingBytes -= Buffer.byteLength(pending) + 1; this.pending.delete(key + characterId); }
    }
    if (!this.subscriptions.delete(characterId)) return;
    this.forgetSub(characterId);
    if (this.subscriptions.size) { this.pumpSubs(); return; }
    this.clearReconnect();
    this.destroySocket();
    this.attempt = 0; // nobody wants the hub any more: the next session starts at the first step
  }

  forgetSub(characterId) { this.resubQueue.delete(characterId); this.inFlight.delete(characterId); }

  // Send queued re-SUBs while fewer than subWindow lines are unanswered. No timer: an answer (release) or a timeout pass of the PING
  // ticker (expireSubs) calls this. A character that left, or was sent by the user meanwhile, is skipped.
  pumpSubs() {
    while (this.connected && this.resubQueue.size && this.inFlight.size < this.subWindow) {
      const id = this.resubQueue.values().next().value;
      this.resubQueue.delete(id);
      const entry = this.subscriptions.get(id);
      if (!entry) continue;
      this.send(this.subscriptionLine(id, entry));
      this.inFlight.set(id, this.clock());
    }
  }

  // The hub answered this character (any frame or control line): its slot is free.
  release(characterId) { if (this.inFlight.delete(characterId)) this.pumpSubs(); }

  // A line nobody answered for silenceMs frees its slot so a silent character cannot hold the queue (counted, normally 0).
  expireSubs() {
    const now = this.clock();
    let freed = 0;
    for (const [id, at] of this.inFlight) if (now - at >= this.silenceMs) { this.inFlight.delete(id); freed += 1; }
    if (!freed) return;
    this.metrics.subTimeouts += freed;
    this.pumpSubs();
  }

  // Only a connection that stayed up for stableMs earns the first backoff step again (a hub that accepts and drops the node
  // again must not be retried at the first step forever). Judged when the connection ends: no timer.
  settleBackoff() { if (this.clock() - this.connectedAt >= this.stableMs) this.attempt = 0; }

  subscriptionLine(id, entry) {
    return subLine('SUB', id, entry.token);
  }

  requestSnapshot(characterId) { return this.connected ? this.send(`SNAP ${characterId}`) : false; }

  send(line) {
    if (!this.connected || !this.socket) return false;
    if (this.blocked) {
      const [verb, cid] = line.split(' ');
      const key = verb === 'PING' ? 'PING' : (verb === 'SNAP' ? 'SNAP:' : 'OWNER:') + cid;
      if (verb === 'SUB' || verb === 'RESUME' || verb === 'UNSUB') {
        const snap = this.pending.get('SNAP:' + cid);
        if (snap) { this.pendingBytes -= Buffer.byteLength(snap) + 1; this.pending.delete('SNAP:' + cid); }
      }
      const previous = this.pending.get(key);
      if (previous) this.pendingBytes -= Buffer.byteLength(previous) + 1;
      this.pending.set(key, line);
      this.pendingBytes += Buffer.byteLength(line) + 1;
      if (this.pending.size > 4096 || this.pendingBytes > 262144) {
        const socket = this.socket;
        socket.destroy();
        socket.emit?.('close');
        return false;
      }
      return true;
    }
    const [verb, cid, token] = line.split(' ');
    const entry = this.subscriptions.get(Number(cid));
    const ownerWrite = (verb === 'SUB' || verb === 'RESUME') && entry && (entry.token ?? undefined) === token;
    // write(false) accepted the bytes; queued lines above have not reached the socket.
    if (ownerWrite) entry.sent = true;
    try { this.blocked = this.socket.write(line + '\n') === false; return true; }
    catch { if (ownerWrite) entry.sent = false; this.socket.destroy(); return false; }
  }

  drain(socket) {
    if (socket !== this.socket) return;
    this.blocked = false;
    while (!this.blocked && this.pending.size) {
      const [key, line] = this.pending.entries().next().value;
      this.pending.delete(key);
      this.pendingBytes -= Buffer.byteLength(line) + 1;
      this.send(line);
    }
  }

  clearOutput() {
    this.blocked = false; this.pending.clear(); this.pendingBytes = 0;
    this.resubQueue.clear(); this.inFlight.clear();
    for (const entry of this.subscriptions.values()) entry.sent = false;
  }

  open() {
    if (this.socket || this.timer || this.stopped || !this.subscriptions.size) return;
    const socket = this.connect({ host: this.host, port: this.port });
    this.socket = socket;
    socket.setEncoding?.('utf8');
    socket.setNoDelay?.(true);
    socket.on('connect', () => {
      if (this.socket !== socket) return;
      this.connected = true;
      this.buffer = '';
      this.lastRxAt = this.connectedAt = this.clock();
      this.startPing(socket);
      this.metrics.connects += 1;
      // Native answers every SUB with a full, including holders re-sent after TCP reconnect: send them through the window.
      this.emitState(true);
      this.resubQueue = new Set(this.subscriptions.keys());
      this.pumpSubs();
    });
    socket.on('drain', () => this.drain(socket));
    socket.on('data', (chunk) => { this.lastRxAt = this.clock(); this.feed(String(chunk)); });
    const lost = () => {
      if (this.socket !== socket) return;
      this.stopPing();
      this.clearOutput();
      this.socket = null;
      const wasConnected = this.connected;
      if (wasConnected) this.settleBackoff();
      this.connected = false;
      if (wasConnected) this.emitState(false);
      this.scheduleReconnect();
    };
    socket.on('error', () => {});
    socket.on('close', lost);
  }

  // The hub drops a node after 15 s of upstream silence, so PING every pingMs; no downlink (PONG counts)
  // for silenceMs means the hub is gone or half-open: destroy the socket and let the backoff reconnect re-SUB.
  startPing(socket) {
    this.stopPing();
    this.ticker = this.setTicker(() => {
      if (this.socket !== socket || !this.connected) return this.stopPing();
      if (this.clock() - this.lastRxAt > this.silenceMs) {
        this.metrics.silenceResets += 1;
        try { socket.destroy(); } catch {}
        socket.emit?.('close');
        return;
      }
      this.expireSubs();
      this.metrics.pings += 1;
      this.send('PING');
    }, this.pingMs);
    this.ticker?.unref?.();
  }

  stopPing() {
    if (this.ticker) this.clearTicker(this.ticker);
    this.ticker = null;
  }

  scheduleReconnect() {
    if (this.stopped || !this.subscriptions.size || this.timer) return;
    const ceiling = Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** this.attempt);
    const delay = Math.round(ceiling / 2 + (this.random() * ceiling) / 2);
    this.attempt += 1;
    this.timer = this.setTimer(() => {
      this.timer = null;
      this.metrics.reconnects += 1;
      this.open();
    }, delay);
    this.timer?.unref?.();
  }

  clearReconnect() {
    if (this.timer) this.clearTimer(this.timer);
    this.timer = null;
  }

  destroySocket() {
    this.stopPing();
    this.clearOutput();
    const socket = this.socket;
    this.socket = null;
    const wasConnected = this.connected;
    this.connected = false;
    try { socket?.destroy(); } catch {}
    if (wasConnected) this.emitState(false);
  }

  emitState(up) { for (const listener of this.stateListeners) listener(up); }

  feed(text) {
    this.buffer += text;
    let index;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).replace(/\r$/, '');
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      if (line === 'PONG') continue;
      const control = /^(TAKEN|REJECT) (\d+) ([A-Za-z0-9._:-]{1,64})$/.exec(line);
      if (control) {
        const cid = Number(control[2]), token = control[3];
        const entry = this.subscriptions.get(cid);
        if (control[1] === 'REJECT' && entry?.token === token) entry.established = false;
        for (const listener of control[1] === 'TAKEN' ? this.takenListeners : this.rejectListeners) listener({ cid, token });
        this.release(cid);
        continue;
      }
      let event;
      try { event = JSON.parse(line.startsWith(WIRE_EVENT_PREFIX) ? line.slice(WIRE_EVENT_PREFIX.length) : line); } catch { this.metrics.badLines += 1; continue; }
      const entry = this.subscriptions.get(Number(event?.cid));
      // A late old-owner frame cannot acknowledge an ownership command still in pending.
      if (entry && !entry.sent) continue;
      if (entry && event.v === 1 && typeof event.epoch === 'string' && event.epoch && Number.isSafeInteger(event.seq) && event.seq >= 0) {
        if ((event.t === 'full' && isObject(event.f)) || event.t === 'gone') {
          if (entry.epoch !== event.epoch || !Number.isSafeInteger(entry.seq) || event.seq >= entry.seq) {
            entry.established = true; entry.epoch = event.epoch; entry.seq = event.seq;
          }
        } else if (event.t === 'delta' && isObject(event.f) && entry.epoch === event.epoch && event.seq === entry.seq + 1) entry.seq = event.seq;
      }
      for (const listener of this.eventListeners) listener(event);
      if (entry) this.release(Number(event.cid));
    }
    if (this.buffer.length > MAX_LINE_BYTES) { this.buffer = ''; this.metrics.badLines += 1; }
  }
}

// G8L-211 W2 fix3 (整合預演 r2 §1): the last pushed position of a character whose last viewer just left. A page that leaves
// for another page (World Tree → gacha) closes its stream before the next page subscribes; for that gap the World Tree
// check keeps the pushed map instead of the trailing live row. Bounded (newest kept, oldest dropped) and short-lived.
export const RELEASED_POSITION_LIMIT = 1024;
export const RELEASED_POSITION_TTL_MS = 10_000;

export class PaNotifyRelay {
  constructor({ transport, ringSize = 64, snapshotRetryMs = 1_000, clock = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, commandSource = 'web', random = Math.random }) {
    Object.assign(this, { transport, ringSize, snapshotRetryMs, clock, setTimer, clearTimer, random });
    this.channels = new Map();
    this.releasedPositions = new Map(); // characterId -> { map, rev, at }
    this.listeners = new Set();
    this.healthy = false;
    this.metrics = { events: 0, gaps: 0, snapshots: 0, dropped: 0, resets: 0, droppedCommands: 0, commandEvents: 0, gachaHints: 0, rejects: 0 };
    this.setCommandSource(commandSource);
    transport.onEvent((event) => this.handle(event));
    transport.onState((up) => this.hubState(up));
    this.takenListeners = new Set();
    transport.onTaken?.((taken) => this.handleTaken(taken));
    transport.onReject?.((entry) => this.handleReject(entry));
  }

  get reconnects() { return this.transport.metrics?.reconnects ?? 0; }

  onEvent(listener) {
    assertHandlerNativeWaitAllowed('PaNotifyRelay.onEvent');
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setCommandSource(value) { this.commandSource = COMMAND_SOURCES.includes(value) ? value : 'web'; }

  onTaken(listener) { this.takenListeners.add(listener); return () => this.takenListeners.delete(listener); }

  // `token` identifies the one web connection that holds the character; a new token takes it over.
  subscribe(characterId, token = null, { resume = false, lastSeq = null, combatBase = false } = {}) {
    let channel = this.channels.get(characterId);
    if (!channel) {
      channel = { cid: characterId, token, refs: 0, epoch: null, seq: 0, f: null, ring: [], awaitingFull: true, lastSnapshotAt: 0, updatedAt: 0 };
      this.channels.set(characterId, channel);
      this.transport.subscribe(characterId, token, resume, lastSeq);
    } else if (channel.token !== token) {
      channel.awaitingFull = true; channel.gone = false; channel.ring = [];
      channel.token = token;
      this.transport.subscribe(characterId, token, resume, lastSeq);
    } else if (combatBase) this.resubscribeCombat(characterId, token);
    channel.refs += 1;
  }

  // SNAP only refreshes state. Combat replay requires a real SUB without changing viewer refs.
  resubscribeCombat(characterId, token) {
    const channel = this.channels.get(characterId);
    if (!channel || channel.token !== token || channel.refs < 1) return false;
    this.transport.subscribe(characterId, token, false);
    return true;
  }

  // Last viewer releases upstream ownership immediately; idle characters produce no notify work.
  unsubscribe(characterId) {
    const channel = this.channels.get(characterId);
    if (!channel || --channel.refs > 0) return;
    this.channels.delete(characterId);
    this.keepReleasedPosition(characterId, channel);
    this.transport.unsubscribe(characterId, channel.token);
    this.emit({ type: 'released', cid: characterId });
  }

  // The hub says another connection holds the character now: forget our subscription, tell the broker.
  handleTaken({ cid, token }) {
    const channel = this.channels.get(cid);
    if (channel && channel.token === token) {
      this.channels.delete(cid);
      this.transport.drop?.(cid);
      this.emit({ type: 'released', cid });
    }
    for (const listener of this.takenListeners) listener({ cid, token });
  }

  // Native's owner table is full and it refused this SUB. The relay does not retry (G8L-211 P0 F167; 轉接站不重試): it forgets the
  // character and tells the broker once, with a jittered hint (5000..10000 ms) the page uses as the floor of its own gated
  // reconnect. Nothing is scheduled here, and no UNSUB goes out (the hub never took the SUB).
  handleReject({ cid, token }) {
    const channel = this.channels.get(cid);
    if (!channel || channel.token !== token) return;
    this.channels.delete(cid);
    this.transport.drop?.(cid);
    this.metrics.rejects += 1;
    this.emit({ type: 'released', cid });
    this.emit({ type: 'reject', cid, token, retryMs: 5000 + Math.floor(this.random() * 5000) });
  }

  // Current mirror, or null while it cannot be trusted (no full yet / gap / hub down).
  mirror(characterId) {
    const channel = this.channels.get(characterId);
    if (!channel || channel.awaitingFull || channel.epoch === null) return null;
    return { epoch: channel.epoch, seq: channel.seq, f: channel.f, updatedAt: channel.updatedAt, changedAt: channel.changedAt, sentAt: channel.sentAt };
  }

  keepReleasedPosition(characterId, channel) {
    this.releasedPositions.delete(characterId);
    if (channel.awaitingFull || channel.gone || channel.epoch === null || typeof channel.f?.map !== 'string') return;
    this.releasedPositions.set(characterId, { map: channel.f.map, rev: channel.f.rev ?? null, at: this.clock() });
    while (this.releasedPositions.size > RELEASED_POSITION_LIMIT) this.releasedPositions.delete(this.releasedPositions.keys().next().value);
  }

  // The position kept when the last viewer left, while still recent and no newer full / gone of a new channel replaced it.
  released(characterId) {
    const entry = this.releasedPositions.get(characterId);
    if (!entry) return null;
    if (this.clock() - entry.at >= RELEASED_POSITION_TTL_MS) { this.releasedPositions.delete(characterId); return null; }
    return { map: entry.map, rev: entry.rev };
  }

  // A viewer holds this character's channel, so a full/delta can still arrive (W-SETTLE waits only then).
  watching(characterId) {
    const channel = this.channels.get(characterId);
    return Boolean(channel && !channel.gone);
  }

  terminal(characterId) {
    const channel = this.channels.get(characterId);
    return channel?.gone ? { type: 'gone', cid: characterId, epoch: channel.epoch, seq: channel.seq, r: channel.goneReason } : null;
  }

  // Events after lastSeq for the same epoch, [] when current, null when the ring cannot bridge it.
  replay(characterId, epoch, lastSeq) {
    const channel = this.channels.get(characterId);
    if (!channel || channel.awaitingFull || channel.epoch !== epoch || !Number.isSafeInteger(lastSeq)) return null;
    if (lastSeq === channel.seq) return [];
    if (lastSeq > channel.seq) return null;
    const first = channel.ring[0];
    if (!first || first.seq > lastSeq + 1) return null;
    return channel.ring.filter((entry) => entry.seq > lastSeq);
  }

  requestSnapshot(characterId, { connect = false } = {}) {
    const channel = this.channels.get(characterId);
    if (!channel || channel.gone) return false;
    const now = this.clock();
    // Each SSE connect gets one request even when the previous connection just asked.
    if (!connect && channel.lastSnapshotAt && now - channel.lastSnapshotAt < this.snapshotRetryMs) return false;
    channel.lastSnapshotAt = now;
    this.metrics.snapshots += 1;
    return this.transport.requestSnapshot(characterId);
  }

  hubState(up) {
    this.healthy = up;
    // Events are lost while the hub is away, so the mirror is untrusted from the moment it drops
    // (mirror() is null, viewers fall back to the legacy state frame) until the hub answers the re-SUB with a full.
    for (const channel of this.channels.values()) { channel.awaitingFull = true; channel.lastSnapshotAt = 0; }
  }

  emit(event) { for (const listener of this.listeners) listener(event); }

  resync(channel, reason, expected, got) {
    channel.awaitingFull = true;
    channel.ring = [];
    this.emit({ type: 'resync', cid: channel.cid, epoch: channel.epoch, expected, got, reason });
  }

  // The character is not on the map-server: nothing to mirror until the hub sends a full again (Native sends it by itself
  // once the character is resident). r tells the browser why: NOT_RESIDENT (not loaded yet) or FORGET (it left).
  handleGone(channel, event) {
    if (channel.epoch === event.epoch && event.seq <= channel.seq) { this.metrics.dropped += 1; return; }
    this.metrics.events += 1;
    const r = typeof event.r === 'string' && event.r ? event.r : undefined;
    this.releasedPositions.delete(channel.cid);
    Object.assign(channel, { awaitingFull: true, gone: true, goneReason: r, epoch: event.epoch, seq: event.seq, f: null, ring: [] });
    this.emit({ type: 'gone', cid: channel.cid, epoch: event.epoch, seq: event.seq, r });
  }

  handle(event) {
    const channel = isObject(event) ? this.channels.get(Number(event.cid)) : null;
    // Combat has its own epoch/base/cs tracker, including before a state full or after gone.
    if (channel && event.v === 1 && event.t === 'combat') {
      this.emit({ ...event, type: 'combat', cid: channel.cid });
      return;
    }
    if (channel && event.t === 'command') {
      if (this.commandSource === 'web' || !validCommandFrame(event, channel.cid)) { this.metrics.droppedCommands += 1; return; }
      this.metrics.commandEvents += 1;
      this.emit({ ...event, type: 'command', cid: channel.cid });
      return;
    }
    // TODO(#55): reserved auxiliary Native push contract. These events do not
    // advance the full/delta sequence. No DB projection is fetched for them.
    if (channel && event.v === 1 && ['position', 'social', 'voice', 'gameplay', 'service', 'mail', 'diary', 'reset'].includes(event.t)) {
      if (channel.awaitingFull || channel.gone || event.epoch !== channel.epoch) { this.metrics.dropped += 1; return; }
      if (event.t === 'service' && event.serviceKind === 'GACHA') {
        if (!validGachaHint(event)) { this.metrics.dropped += 1; return; }
        this.metrics.gachaHints += 1;
      }
      if (event.t === 'position' && (!Number.isFinite(event.x) || !Number.isFinite(event.y) || !Number.isFinite(event.sentAt) || typeof event.map !== 'string')) { this.metrics.dropped += 1; return; }
      this.emit({ ...event, type: event.t, cid: channel.cid });
      return;
    }
    const valid = channel && event.v === 1 && typeof event.epoch === 'string' && event.epoch &&
      Number.isSafeInteger(event.seq) && event.seq >= 0 && isObject(event.f) && (event.t === 'full' || event.t === 'delta');
    if (channel && event.v === 1 && event.t === 'gone' && typeof event.epoch === 'string' && event.epoch && Number.isSafeInteger(event.seq) && event.seq >= 0) { this.handleGone(channel, event); return; }
    if (!valid) { this.metrics.dropped += 1; return; }
    this.metrics.events += 1;
    const now = this.clock();
    // Native send time (ms epoch) kept apart from the receive time: a late-arriving old sample must not look new.
    const sent = Number.isFinite(event.ts) && event.ts > 1e12 && event.ts <= now ? event.ts : now;
    if (event.t === 'full') {
      // A full older than what the mirror already applied (same epoch) is stale.
      if (channel.epoch === event.epoch && (event.seq < channel.seq || (channel.gone && event.seq === channel.seq))) { this.metrics.dropped += 1; return; }
      // Native puts the slot list only in a fresh-baseline full (SUB, SNAP, epoch, after gone: d:[], then the slot records
      // as deltas). A map-change full (r=MAP: warp, teleport, respawn) carries inv {gen,n} without d: the viewer already
      // holds the bag (Native inventory_feed / set_resync_handler). Same epoch and a mirror in step keep their slots.
      const slots = channel.epoch === event.epoch && !channel.awaitingFull && Array.isArray(channel.f?.inv?.d) ? channel.f.inv.d : null;
      channel.epoch = event.epoch;
      channel.seq = event.seq;
      channel.f = { ...event.f };
      if (slots && isObject(event.f.inv) && !('d' in event.f.inv)) channel.f.inv = { ...event.f.inv, d: slots };
      this.releasedPositions.delete(channel.cid);
      channel.awaitingFull = false;
      channel.gone = false;
      channel.updatedAt = now;
      channel.changedAt = Object.fromEntries(Object.keys(event.f).map(key => [key, now]));
      channel.sentAt = Object.fromEntries(Object.keys(event.f).map(key => [key, sent]));
      channel.ring = [];
      // Viewers get the full as Native sent it (their client keeps its bag the same way); only the mirror holds the kept slots.
      this.emit({ type: 'full', cid: channel.cid, epoch: event.epoch, seq: event.seq, ts: event.ts, reason: event.r ?? 'native', f: event.f, updatedAt: channel.updatedAt, changedAt: channel.changedAt, sentAt: channel.sentAt });
      return;
    }
    if (channel.gone) {
      // Logout: Native sends gone NOT_RESIDENT, the closing PHASE as the next seq (r=RELEASED, resident:false), then gone
      // FORGET. Only that next-seq closing delta is forwarded as it is; the mirror stays empty (a full is still awaited). Any
      // other delta, a gap, a duplicate or another epoch waits for the full as before.
      if (event.t === 'delta' && event.epoch === channel.epoch && event.seq === channel.seq + 1 && (event.r === 'RELEASED' || event.f?.resident === false)) {
        channel.seq = event.seq;
        this.emit({ type: 'delta', cid: channel.cid, epoch: event.epoch, seq: event.seq, ts: event.ts, u: event.u, r: event.r, f: event.f });
        return;
      }
      this.metrics.dropped += 1; return;
    }
    if (channel.epoch === null) { this.metrics.dropped += 1; return; }
    if (event.epoch !== channel.epoch) {
      this.metrics.resets += 1;
      channel.epoch = event.epoch;
      channel.seq = 0;
      channel.f = null;
      this.resync(channel, 'epoch', null, event.seq);
      this.metrics.dropped += 1;
      return;
    }
    if (channel.awaitingFull) { this.metrics.dropped += 1; return; }
    if (event.seq <= channel.seq) { this.metrics.dropped += 1; return; }
    if (event.seq !== channel.seq + 1) {
      this.metrics.gaps += 1;
      this.metrics.dropped += 1;
      this.resync(channel, 'gap', channel.seq + 1, event.seq);
      return;
    }
    for (const key of Object.keys(event.f)) if (JSON.stringify(channel.f?.[key]) !== JSON.stringify(event.f[key])) { (channel.changedAt ??= {})[key] = now; (channel.sentAt ??= {})[key] = sent; }
    channel.f = mergeFields(channel.f, event.f);
    channel.seq = event.seq;
    channel.updatedAt = now;
    const delta = { type: 'delta', cid: channel.cid, epoch: event.epoch, seq: event.seq, ts: event.ts, u: event.u, r: event.r, f: event.f };
    channel.ring.push(delta);
    if (channel.ring.length > this.ringSize) channel.ring.shift();
    this.emit(delta);
  }

  stop() {
    this.channels.clear();
    this.transport.stop?.();
  }
}

// No default port: the relay exists only when PERSISTENT_AGENT_EVENT_PORT is set (recommended 39112).
// 39110 (command WAKE_PORT) and 39111 (RESULT_WAKE, UDP on the dashboard) belong to other channels;
// a hub port equal to those or to the configured wake ports is refused instead of colliding.
export const RESERVED_WAKE_PORTS = Object.freeze([39110, 39111]);

export function createPaNotifyRelayFromEnv(env = process.env, options = {}) {
  const port = /^\d+$/.test(String(env.PERSISTENT_AGENT_EVENT_PORT ?? '')) ? Number(env.PERSISTENT_AGENT_EVENT_PORT) : 0;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) return null;
  const taken = [...RESERVED_WAKE_PORTS, Number(env.PERSISTENT_AGENT_WAKE_PORT), Number(env.PERSISTENT_AGENT_RESULT_WAKE_PORT)];
  if (taken.includes(port)) {
    (options.warn ?? console.warn)(`PA_NOTIFY_PORT_COLLISION PERSISTENT_AGENT_EVENT_PORT=${port} collides with a wake port; relay disabled`);
    return null;
  }
  const transport = new TcpHubTransport({ host: env.PA_NOTIFY_HOST || '127.0.0.1', port, ...options });
  transport.start();
  return new PaNotifyRelay({ transport });
}
