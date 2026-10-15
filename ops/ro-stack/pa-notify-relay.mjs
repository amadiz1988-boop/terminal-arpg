// G8L-211: Web side of the Native active-notify channel. Native (map-server) is
// the subscription hub; this node subscribes per character that has a live SSE
// viewer and mirrors the ordered PA_EVT_V1 stream. Wire format:
// docs/g211/notify-wire-protocol.md. The transport is an interface
// (start/stop/subscribe/unsubscribe/requestSnapshot/onEvent/onState) so Redis can replace TCP.
import { connect as netConnect } from 'node:net';

export const WIRE_EVENT_PREFIX = 'PA_EVT_V1 ';
const MAX_LINE_BYTES = 64 * 1024;

const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);

// Plain objects (supply, cycles, inv) merge one level; scalars and arrays ([cur,max]) replace.
export function mergeFields(base, patch) {
  const result = { ...(base ?? {}) };
  for (const [key, value] of Object.entries(patch ?? {}))
    result[key] = isObject(value) && isObject(result[key]) ? { ...result[key], ...value } : value;
  return result;
}

const subLine = (verb, characterId, token) => (token ? `${verb} ${characterId} ${token}` : `${verb} ${characterId}`);

export class TcpHubTransport {
  constructor({
    host = '127.0.0.1', port, connect = netConnect, random = Math.random,
    setTimer = setTimeout, clearTimer = clearTimeout, baseDelayMs = 500, maxDelayMs = 30_000,
    clock = Date.now, setTicker = setInterval, clearTicker = clearInterval, pingMs = 5_000, silenceMs = 15_000,
  }) {
    Object.assign(this, { host, port, connect, random, setTimer, clearTimer, baseDelayMs, maxDelayMs, clock, setTicker, clearTicker, pingMs, silenceMs });
    this.ticker = null;
    this.lastRxAt = 0;
    this.subscriptions = new Map(); // characterId -> token of the current holder on this node
    this.eventListeners = new Set();
    this.stateListeners = new Set();
    this.takenListeners = new Set();
    this.socket = null;
    this.connected = false;
    this.attempt = 0;
    this.timer = null;
    this.stopped = true;
    this.buffer = '';
    this.metrics = { reconnects: 0, connects: 0, badLines: 0, pings: 0, silenceResets: 0 };
  }

  onEvent(listener) { this.eventListeners.add(listener); }
  onState(listener) { this.stateListeners.add(listener); }
  onTaken(listener) { this.takenListeners.add(listener); }

  // Nothing is opened until the first subscription: idle cost is zero.
  start() { this.stopped = false; if (this.subscriptions.size) this.open(); }

  stop() {
    this.stopped = true;
    this.clearReconnect();
    this.destroySocket();
  }

  // SUB takes the character over; `resume` (RESUME) only claims it while nobody else holds it.
  subscribe(characterId, token = null, resume = false) {
    this.subscriptions.set(characterId, token);
    if (this.connected) this.send(subLine(resume ? 'RESUME' : 'SUB', characterId, token));
    else if (!this.stopped) this.open();
  }

  unsubscribe(characterId, token = null) {
    if (!this.subscriptions.has(characterId)) return;
    const held = this.subscriptions.get(characterId);
    this.subscriptions.delete(characterId);
    if (this.connected) this.send(subLine('UNSUB', characterId, token ?? held));
    if (!this.subscriptions.size) { this.clearReconnect(); this.destroySocket(); }
  }

  // The hub already moved on (TAKEN): forget the subscription without telling it.
  drop(characterId) {
    if (!this.subscriptions.delete(characterId) || this.subscriptions.size) return;
    this.clearReconnect();
    this.destroySocket();
  }

  requestSnapshot(characterId) { return this.connected ? this.send(`SNAP ${characterId}`) : false; }

  send(line) {
    try { return this.socket?.write(`${line}\n`) !== undefined; } catch { return false; }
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
      this.attempt = 0;
      this.buffer = '';
      this.lastRxAt = this.clock();
      this.startPing(socket);
      this.metrics.connects += 1;
      // The hub answers every SUB/RESUME with a full event, so reconnect re-syncs by itself.
      // RESUME, not SUB: another node may have taken the character over while the hub was away.
      for (const [id, token] of this.subscriptions) this.send(subLine(token ? 'RESUME' : 'SUB', id, token));
      this.emitState(true);
    });
    socket.on('data', (chunk) => { this.lastRxAt = this.clock(); this.feed(String(chunk)); });
    const lost = () => {
      if (this.socket !== socket) return;
      this.stopPing();
      this.socket = null;
      const wasConnected = this.connected;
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
      const taken = /^TAKEN (\d+) ([A-Za-z0-9_-]{8,64})$/.exec(line);
      if (taken) { for (const listener of this.takenListeners) listener({ cid: Number(taken[1]), token: taken[2] }); continue; }
      if (!line.startsWith(WIRE_EVENT_PREFIX)) { this.metrics.badLines += 1; continue; }
      let event;
      try { event = JSON.parse(line.slice(WIRE_EVENT_PREFIX.length)); } catch { this.metrics.badLines += 1; continue; }
      for (const listener of this.eventListeners) listener(event);
    }
    if (this.buffer.length > MAX_LINE_BYTES) { this.buffer = ''; this.metrics.badLines += 1; }
  }
}

export class PaNotifyRelay {
  constructor({ transport, ringSize = 64, lingerMs = 60_000, snapshotRetryMs = 1_000, clock = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
    Object.assign(this, { transport, ringSize, lingerMs, snapshotRetryMs, clock, setTimer, clearTimer });
    this.channels = new Map();
    this.listeners = new Set();
    this.healthy = false;
    this.metrics = { events: 0, gaps: 0, snapshots: 0, dropped: 0, resets: 0 };
    transport.onEvent((event) => this.handle(event));
    transport.onState((up) => this.hubState(up));
    this.takenListeners = new Set();
    transport.onTaken?.((taken) => this.handleTaken(taken));
  }

  get reconnects() { return this.transport.metrics?.reconnects ?? 0; }

  onEvent(listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }

  onTaken(listener) { this.takenListeners.add(listener); return () => this.takenListeners.delete(listener); }

  // `token` identifies the one web connection that holds the character; a new token takes it over.
  subscribe(characterId, token = null, { resume = false } = {}) {
    let channel = this.channels.get(characterId);
    if (!channel) {
      channel = { cid: characterId, token, refs: 0, epoch: null, seq: 0, f: null, ring: [], awaitingFull: true, lastSnapshotAt: 0, updatedAt: 0, changedAt: 0, linger: null };
      this.channels.set(characterId, channel);
      this.transport.subscribe(characterId, token, resume);
    } else if (channel.token !== token) {
      channel.token = token;
      this.transport.subscribe(characterId, token, resume);
    }
    if (channel.linger) { this.clearTimer(channel.linger); channel.linger = null; }
    channel.refs += 1;
  }

  // The mirror (and the hub subscription) outlives the last viewer by lingerMs so a quick reconnect
  // replays; UNSUB <cid> <token> goes out when that expires. No timer otherwise.
  unsubscribe(characterId) {
    const channel = this.channels.get(characterId);
    if (!channel || --channel.refs > 0) return;
    channel.refs = 0;
    channel.linger = this.setTimer(() => {
      if (channel.refs > 0) return;
      this.channels.delete(characterId);
      this.transport.unsubscribe(characterId, channel.token);
    }, this.lingerMs);
    channel.linger?.unref?.();
  }

  // The hub says another connection holds the character now: forget our subscription, tell the broker.
  handleTaken({ cid, token }) {
    const channel = this.channels.get(cid);
    if (channel && channel.token === token) {
      if (channel.linger) this.clearTimer(channel.linger);
      this.channels.delete(cid);
      this.transport.drop?.(cid);
    }
    for (const listener of this.takenListeners) listener({ cid, token });
  }

  // Current mirror, or null while it cannot be trusted (no full yet / gap / hub down).
  mirror(characterId) {
    const channel = this.channels.get(characterId);
    if (!channel || channel.awaitingFull || channel.epoch === null) return null;
    return { epoch: channel.epoch, seq: channel.seq, f: channel.f, updatedAt: channel.updatedAt, changedAt: channel.changedAt };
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

  requestSnapshot(characterId) {
    const channel = this.channels.get(characterId);
    if (!channel) return false;
    const now = this.clock();
    if (channel.lastSnapshotAt && now - channel.lastSnapshotAt < this.snapshotRetryMs) return false;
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
    this.requestSnapshot(channel.cid);
  }

  // The character left the map-server: nothing to mirror until the hub sends a full again.
  handleGone(channel, event) {
    this.metrics.events += 1;
    channel.awaitingFull = true;
    channel.ring = [];
    if (channel.epoch === event.epoch && Number.isSafeInteger(event.seq) && event.seq > channel.seq) channel.seq = event.seq;
    this.emit({ type: 'resync', cid: channel.cid, epoch: channel.epoch, expected: null, got: event.seq ?? null, reason: 'gone' });
  }

  handle(event) {
    const channel = isObject(event) ? this.channels.get(Number(event.cid)) : null;
    const valid = channel && event.v === 1 && typeof event.epoch === 'string' && event.epoch &&
      Number.isSafeInteger(event.seq) && event.seq >= 0 && isObject(event.f) && (event.t === 'full' || event.t === 'delta');
    if (channel && event.v === 1 && event.t === 'gone' && typeof event.epoch === 'string' && event.epoch) { this.handleGone(channel, event); return; }
    if (!valid) { this.metrics.dropped += 1; return; }
    this.metrics.events += 1;
    const now = this.clock();
    if (event.t === 'full') {
      // A full older than what the mirror already applied (same epoch) is stale.
      if (!channel.awaitingFull && channel.epoch === event.epoch && event.seq < channel.seq) { this.metrics.dropped += 1; return; }
      channel.epoch = event.epoch;
      channel.seq = event.seq;
      channel.f = { ...event.f };
      channel.awaitingFull = false;
      channel.updatedAt = channel.changedAt = now;
      channel.ring = [];
      this.emit({ type: 'full', cid: channel.cid, epoch: event.epoch, seq: event.seq, ts: event.ts, reason: event.r ?? 'native', f: channel.f });
      return;
    }
    if (channel.epoch === null) { this.metrics.dropped += 1; this.requestSnapshot(channel.cid); return; }
    if (event.epoch !== channel.epoch) {
      this.metrics.resets += 1;
      channel.epoch = event.epoch;
      channel.seq = 0;
      channel.f = null;
      this.resync(channel, 'epoch', null, event.seq);
      this.metrics.dropped += 1;
      return;
    }
    if (channel.awaitingFull) { this.metrics.dropped += 1; this.requestSnapshot(channel.cid); return; }
    if (event.seq <= channel.seq) { this.metrics.dropped += 1; return; }
    if (event.seq !== channel.seq + 1) {
      this.metrics.gaps += 1;
      this.metrics.dropped += 1;
      this.resync(channel, 'gap', channel.seq + 1, event.seq);
      return;
    }
    const before = JSON.stringify([channel.f?.phase, channel.f?.mode, channel.f?.owner, channel.f?.own, channel.f?.map, channel.f?.supply?.item, channel.f?.supply?.amount]);
    channel.f = mergeFields(channel.f, event.f);
    channel.seq = event.seq;
    channel.updatedAt = now;
    if (before !== JSON.stringify([channel.f.phase, channel.f.mode, channel.f.owner, channel.f.own, channel.f.map, channel.f.supply?.item, channel.f.supply?.amount])) channel.changedAt = now;
    const delta = { type: 'delta', cid: channel.cid, epoch: event.epoch, seq: event.seq, ts: event.ts, u: event.u, r: event.r, f: event.f };
    channel.ring.push(delta);
    if (channel.ring.length > this.ringSize) channel.ring.shift();
    this.emit(delta);
  }

  stop() {
    for (const channel of this.channels.values()) if (channel.linger) this.clearTimer(channel.linger);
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
