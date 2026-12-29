import { assertHandlerNativeWaitAllowed } from './persistent-agent/handler-native-wait-context.mjs';
// G8L-211: Web side of the Native active-notify channel. Native (map-server) is
// the subscription hub; this node subscribes per character that has a live SSE
// viewer and forwards the ordered plain-JSON stream, holding only sequence facts (epoch, seq, gone, ring); field values
// live in the consumer projection (pa-live-projection.mjs). Wire format:
// docs/g211/notify-wire-protocol.md. The transport is an interface
// (start/stop/subscribe/unsubscribe/requestSnapshot/onEvent/onState) so Redis can replace TCP.
// G8L-211 P0 (W-P0b): the relay stays thin. It never retries a REJECT (the page's gated reconnect does), forgets its reconnect backoff
// only after a connection stayed up for stableMs, and re-SUBs after a reconnect through a window of unanswered lines.
import { createSocket as udpSocket } from 'node:dgram';
import { connect as netConnect } from 'node:net';
import { expandServiceBody } from './persistent-agent/svcsnap-rows.mjs';

const MAX_LINE_BYTES = 64 * 1024;

const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);
// R1 (指令結果推送合約 v0.4 §2.4): a command frame is not part of the state mirror, so awaitingFull/gone/epoch do not
// apply; only its shape is checked. commandSource: web | both | native only decides the W2 comparison; since G8L-211 PK-W4 the Native
// frame is the only result path (the Web no longer reads results on a wake), so no source drops it.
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

// G8L-211 PK-N5 1b: a service window's content, sent once by Native when the window opens (persistent_agent_notify.hpp
// Notifier::service_snapshot; rAthena storage_storageopen -> clif_storagelist). Base64 parts of 5,880 raw bytes (7,840 base64
// characters), at most 32, all or nothing; or one line without d that says it was lost. No seq: not part of full/delta/gone.
export const SVCSNAP_PARTS_MAX = 32;
export const SVCSNAP_PART_CHARS = 7840;
const SVCSNAP_KEYS = new Set(['v', 't', 'cid', 'epoch', 'serviceKind', 'sid', 'rev', 'gen', 'ts', 'part', 'parts', 'd', 'lost']);
const SVCSNAP_KIND = /^[A-Z0-9_]{1,32}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
export const validSvcsnap = (event) => Object.keys(event).every((key) => SVCSNAP_KEYS.has(key)) && SVCSNAP_KIND.test(event.serviceKind ?? '') &&
  Number.isSafeInteger(event.sid) && event.sid >= 1 && uint(event.rev) && uint(event.gen) && uint(event.ts) && (event.parts === 0
    ? event.part === 0 && event.d === undefined && Number.isSafeInteger(event.lost) && event.lost >= 1
    : Number.isSafeInteger(event.parts) && event.parts >= 1 && event.parts <= SVCSNAP_PARTS_MAX && Number.isSafeInteger(event.part) &&
      event.part >= 1 && event.part <= event.parts && event.lost === undefined && typeof event.d === 'string' && event.d.length > 0 &&
      event.d.length <= SVCSNAP_PART_CHARS && event.d.length % 4 === 0 && BASE64.test(event.d));

// Native hub token grammar (valid_token): what a `CMD <cid> <commandId>` may carry.
const HUB_TOKEN = /^[A-Za-z0-9._:-]{1,64}$/;
const subLine = (verb, characterId, token) => (token ? `${verb} ${characterId} ${token}` : `${verb} ${characterId}`);
const viewLine = (characterId, entry) => `${subLine('VIEW', characterId, entry.token)} ${entry.hidden ? 0 : 1}`;
const eyeLine = (characterId, entry) => `${subLine('EYE', characterId, entry.token)} ${entry.half ? 0 : 1}`;

export class TcpHubTransport {
  constructor({
    host = '127.0.0.1', port, connect = netConnect, random = Math.random,
    setTimer = setTimeout, clearTimer = clearTimeout, baseDelayMs = 500, maxDelayMs = 30_000,
    clock = Date.now, setTicker = setInterval, clearTicker = clearInterval, pingMs = 5_000, silenceMs = 15_000,
    stableMs = 10_000, subWindow = 256, createUdp = udpSocket, askCaps = false,
  }) {
    Object.assign(this, { host, port, connect, random, setTimer, clearTimer, baseDelayMs, maxDelayMs, clock, setTicker, clearTicker, pingMs, silenceMs, stableMs, subWindow, createUdp, askCaps });
    // G8L-211 move direct: true only after this connection's hub answered `CAPS MOVE` (Native PERSISTENT_AGENT_MOVE_DIRECT=1). CAPS is
    // asked only when askCaps (the Web switch PERSISTENT_AGENT_MOVE_DIRECT=1): switch off, the wire is exactly as before.
    this.moveDirect = false;
    // G8L-211 PK-N5 1b: true only after this connection's hub answered CAPS with SVC (it sends t:"svcsnap" when a service window opens).
    this.svc = false;
    // G8L-211 nature force: true only after this connection's hub answered a bare FORCE (it takes the weather events that push people).
    this.force = false;
    this.forceAsked = false;
    this.forceListeners = new Map(); // listener -> wanted(): nobody wants it = the bare FORCE is never written
    this.udp = null;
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
    this.bufferBytes = 0;
    this.droppingLine = false;
    this.blocked = false;
    this.pending = new Map();
    this.pendingBytes = 0;
    // PK-N1: CMD lines that found no connection (cid -> line, bounded). They open one (even with no viewer: Native no longer
    // polls) and are sent on connect; overflow reconnects once so Native's accept sweep covers the rows instead.
    this.hintLines = new Map();
    this.hintOverflow = false;
    // Re-SUB pacing after a (re)connect: ids still to send, and the SUBs sent but not answered yet (id -> time sent).
    this.resubQueue = new Set();
    this.inFlight = new Map();
    this.metrics = { reconnects: 0, connects: 0, badLines: 0, pings: 0, silenceResets: 0, subTimeouts: 0, hintsUnsent: 0, hintsDropped: 0, movesSent: 0, movesBlocked: 0 };
  }

  onEvent(listener) {
    assertHandlerNativeWaitAllowed('TcpHubTransport.onEvent');
    this.eventListeners.add(listener);
  }
  onState(listener) { this.stateListeners.add(listener); }
  onTaken(listener) { this.takenListeners.add(listener); }
  onReject(listener) { this.rejectListeners.add(listener); }
  onForce(listener, wanted = () => true) { this.forceListeners.set(listener, wanted); }

  // Nothing is opened until the first subscription: idle cost is zero.
  start() { this.stopped = false; if (this.subscriptions.size) this.open(); }

  stop() {
    this.stopped = true;
    this.clearReconnect();
    this.destroySocket();
    try { this.udp?.close(); } catch {}
    this.udp = null;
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

  // G8L-211 monster groups: the owner's page went to the background (visible false) or is back in front. The browser already says so
  // (POST /api/web-presence); this only passes it on. Native starts every owner in front, so a hidden one goes with each SUB (send).
  view(characterId, visible) {
    const entry = this.subscriptions.get(characterId);
    if (!entry?.token || Boolean(entry.hidden) === !visible) return;
    entry.hidden = !visible;
    if (entry.sent) this.send(viewLine(characterId, entry));
  }

  // The owner's Odin's eye is open by half only (the log beside it), or all of it again. Native starts every owner with all of it, so half
  // goes with each SUB too (send). A Native that does not know the line ignores it.
  eye(characterId, half) {
    const entry = this.subscriptions.get(characterId);
    if (!entry?.token || Boolean(entry.half) === half) return;
    entry.half = half;
    if (entry.sent) this.send(eyeLine(characterId, entry));
  }

  // G8L-211 PK-N1: `CMD <cid> <commandId>` (id only for Native's grammar check and trace; a bad id sends the cid form). A blocked
  // socket queues it under its own CMD: key (latest wins, never replaces a pending SUB/UNSUB); not connected = held and a
  // connection is opened for it (a viewer is not required: Native no longer polls the queue).
  hintCommand(characterId, commandId) {
    if (!Number.isSafeInteger(characterId) || characterId < 1 || characterId > 4294967295) return false;
    const line = typeof commandId === 'string' && HUB_TOKEN.test(commandId) ? `CMD ${characterId} ${commandId}` : `CMD ${characterId}`;
    if (this.connected && this.socket) return this.send(line);
    this.metrics.hintsUnsent += 1;
    if (this.stopped) return false; // Native's startup sweep reads the row
    if (this.hintLines.has(characterId) || this.hintLines.size < 4096) this.hintLines.set(characterId, line);
    else this.hintOverflow = true;
    this.open();
    return false;
  }

  // On connect: send the held CMD lines; a hint-only connection (no viewer) then closes gracefully after the bytes.
  flushHints(socket) {
    if (this.hintOverflow) {
      this.hintLines.clear();
      this.destroySocket(); this.open(); // a fresh accept = one Native sweep for the rows whose lines were not kept
      this.hintOverflow = false;
      return;
    }
    for (const line of this.hintLines.values()) this.send(line);
    this.hintLines.clear();
    if (this.subscriptions.size || this.socket !== socket) return;
    for (const queued of this.pending.values()) try { socket.write(`${queued}\n`); } catch {}
    this.pending.clear(); this.pendingBytes = 0;
    this.stopPing(); this.socket = null; this.connected = false; this.blocked = false;
    this.attempt = 0;
    this.emitState(false);
    try { socket.end(); } catch {}
  }

  // G8L-211 move direct (PLAN A′ §3.1): the owner's walk input as one hub line, then the UDP read hint on the hub's port. Never
  // queued: a blocked node answers false (the route says 503), so a MOVE cannot replace a pending SUB/UNSUB of the cid.
  sendMove(characterId, token, n, dir) {
    if (!this.moveDirect || !this.connected || !this.socket || this.blocked) { this.metrics.movesBlocked += 1; return false; }
    if (!this.send(`MOVE ${characterId} ${token} ${n} ${dir}`)) { this.metrics.movesBlocked += 1; return false; }
    this.metrics.movesSent += 1;
    try {
      if (!this.udp) { this.udp = this.createUdp('udp4'); this.udp.on('error', () => {}); this.udp.unref?.(); }
      this.udp.send('PA_HUB_V1', this.port, this.host, () => {});
    } catch {} // a lost hint only waits for the hub's next 100 ms read
    return true;
  }

  // G8L-211 nature force: one weather event (weather-force.mjs), or its cancel. false = no connection, or a hub that does not know it:
  // onForce tells when to send again. Without a viewer there is no connection and nobody to push.
  sendForce(message) { return this.force ? this.send(`FORCE ${JSON.stringify(message)}`) : (this.askForce(), false); } // switched on while connected: ask now
  askForce() { if (!this.forceAsked && [...this.forceListeners.values()].some(wanted => wanted())) this.forceAsked = this.send('FORCE'); } // a separate line: an older Native ignores it

  send(line) {
    if (!this.connected || !this.socket) return false;
    if (this.blocked) {
      const [verb, cid] = line.split(' ');
      const key = verb === 'PING' ? 'PING' : verb === 'EYE' || verb === 'FORCE' ? verb + ':' + cid : (verb === 'SNAP' || verb === 'CMD' ? verb + ':' : 'OWNER:') + cid;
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
    const out = [line, ownerWrite && entry.hidden && viewLine(cid, entry), ownerWrite && entry.half && eyeLine(cid, entry)].filter(Boolean).join('\n');
    try { this.blocked = this.socket.write(out + '\n') === false; return true; }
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
    this.moveDirect = false; // a new connection asks CAPS again
    this.svc = false;
    this.force = this.forceAsked = false;
    // A CMD still queued behind backpressure is kept for the next connection (lost socket or last viewer gone).
    for (const line of this.pending.values()) {
      const [verb, cid] = line.split(' ');
      if (verb === 'CMD' && (this.hintLines.has(Number(cid)) || this.hintLines.size < 4096)) this.hintLines.set(Number(cid), line);
    }
    this.blocked = false; this.pending.clear(); this.pendingBytes = 0;
    this.resubQueue.clear(); this.inFlight.clear();
    for (const entry of this.subscriptions.values()) entry.sent = false;
  }

  open() {
    if (this.socket || this.timer || this.stopped || !(this.subscriptions.size || this.hintLines.size || this.hintOverflow)) return;
    const socket = this.connect({ host: this.host, port: this.port });
    this.socket = socket;
    socket.setEncoding?.('utf8');
    socket.setNoDelay?.(true);
    socket.on('connect', () => {
      if (this.socket !== socket) return;
      this.connected = true;
      this.bufferBytes = 0;
      this.droppingLine = false;
      this.buffer = '';
      this.lastRxAt = this.connectedAt = this.clock();
      this.startPing(socket);
      this.metrics.connects += 1;
      // Native answers every SUB with a full, including holders re-sent after TCP reconnect: send them through the window.
      this.emitState(true);
      this.resubQueue = new Set(this.subscriptions.keys());
      this.pumpSubs();
      // Ask what this hub accepts; an older Native ignores the unknown verb, so moveDirect and svc stay false (DB path). PK-N5 1b:
      // asked on every connection that carries a viewer (SVC); a hint-only one (CMD lines, then closed) has no window to fill.
      // MOVE still counts only with the Web switch (askCaps), which asks as before.
      if (this.askCaps || this.subscriptions.size) this.send('CAPS');
      if (this.subscriptions.size) this.askForce();
      this.flushHints(socket);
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
    if (this.stopped || !(this.subscriptions.size || this.hintLines.size || this.hintOverflow) || this.timer) return;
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
    if (this.hintLines.size) this.open();
  }

  emitState(up) { for (const listener of this.stateListeners) listener(up); }

  feed(text) {
    let start = 0;
    while (start < text.length) {
      const index = text.indexOf('\n', start);
      const part = text.slice(start, index < 0 ? text.length : index);
      if (!this.droppingLine) {
        // Count only new input, never the accumulated prefix again. A final CR may belong to CRLF.
        this.bufferBytes += Buffer.byteLength(part);
        const trailingCr = (part || this.buffer).endsWith('\r');
        if (this.bufferBytes - Number(trailingCr) > MAX_LINE_BYTES) {
          this.buffer = ''; this.bufferBytes = 0;
          this.droppingLine = true;
          this.metrics.badLines += 1;
        } else this.buffer += part;
      }
      if (index < 0) return;
      // An over-limit line stays discarded through LF, even if its tail looks like a valid frame.
      const line = this.droppingLine ? '' : this.buffer.replace(/\r$/, '');
      this.buffer = ''; this.bufferBytes = 0; this.droppingLine = false;
      start = index + 1;
      if (!line) continue;
      if (line === 'PONG') continue;
      if (line === 'FORCE') { this.force = true; for (const listener of this.forceListeners.keys()) listener(); continue; }
      if (line === 'CAPS' || line.startsWith('CAPS ')) { const caps = line.split(' '); this.moveDirect = this.askCaps && caps.includes('MOVE'); this.svc = caps.includes('SVC'); continue; }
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
      try { event = JSON.parse(line); } catch { this.metrics.badLines += 1; continue; }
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
  }
}

export class PaNotifyRelay {
  constructor({ transport, ringSize = 64, snapshotRetryMs = 1_000, clock = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, commandSource = 'web', random = Math.random,
    svcsnapTimeoutMs = 5_000 }) {
    Object.assign(this, { transport, ringSize, snapshotRetryMs, clock, setTimer, clearTimer, random, svcsnapTimeoutMs });
    this.channels = new Map();
    this.listeners = new Set();
    this.healthy = false;
    this.metrics = { events: 0, gaps: 0, snapshots: 0, dropped: 0, resets: 0, droppedCommands: 0, commandEvents: 0, gachaHints: 0, rejects: 0, svcsnaps: 0, svcsnapLost: 0 };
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
  subscribe(characterId, token = null, { resume = false, lastSeq = null } = {}) {
    let channel = this.channels.get(characterId);
    if (!channel) {
      channel = { cid: characterId, token, refs: 0, epoch: null, seq: 0, ring: [], awaitingFull: true, lastSnapshotAt: 0 };
      this.channels.set(characterId, channel);
      this.transport.subscribe(characterId, token, resume, lastSeq);
    } else if (channel.token !== token) {
      channel.awaitingFull = true; channel.gone = false; channel.ring = [];
      channel.token = token;
      this.transport.subscribe(characterId, token, resume, lastSeq);
    }
    channel.refs += 1;
  }

  // Last viewer releases upstream ownership immediately; idle characters produce no notify work.
  unsubscribe(characterId) {
    const channel = this.channels.get(characterId);
    if (!channel || --channel.refs > 0) return;
    this.dropSvcsnap(channel);
    this.channels.delete(characterId);
    this.transport.unsubscribe(characterId, channel.token);
    // trusted: the channel was in step when it closed, so a consumer may keep its last pushed position for a moment.
    this.emit({ type: 'released', cid: characterId, trusted: !channel.awaitingFull && !channel.gone && channel.epoch !== null });
  }

  // The hub says another connection holds the character now: forget our subscription, tell the broker.
  handleTaken({ cid, token }) {
    const channel = this.channels.get(cid);
    if (channel && channel.token === token) {
      this.dropSvcsnap(channel);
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
    this.dropSvcsnap(channel);
    this.channels.delete(cid);
    this.transport.drop?.(cid);
    this.metrics.rejects += 1;
    this.emit({ type: 'released', cid });
    this.emit({ type: 'reject', cid, token, retryMs: 5000 + Math.floor(this.random() * 5000) });
  }

  // The last applied {epoch, seq}, or null while it cannot be trusted (no full yet / gap / hub down).
  position(characterId) {
    const channel = this.channels.get(characterId);
    if (!channel || channel.awaitingFull || channel.epoch === null) return null;
    return { epoch: channel.epoch, seq: channel.seq };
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

  hintCommand(characterId, commandId) { return this.transport.hintCommand(characterId, commandId); }

  // G8L-211 move direct: the hub of this connection declared MOVE (CAPS MOVE); sendMove false = not written (not declared / blocked).
  get moveDirect() { return this.transport.moveDirect === true; }
  // G8L-211 PK-N5 1b: the hub of this connection sends service snapshots (CAPS ... SVC). Until PK-N5 2 a Web without it reads as before.
  get serviceSnapshots() { return this.transport.svc === true; }
  sendMove(characterId, token, n, dir) { return this.transport.sendMove?.(characterId, token, n, dir) === true; }
  onForce(listener, wanted) { this.transport.onForce?.(listener, wanted); }
  sendForce(message) { return this.transport.sendForce?.(message) === true; }
  view(characterId, visible) { this.transport.view?.(characterId, visible); }
  eye(characterId, half) { this.transport.eye?.(characterId, half); }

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
    // Events are lost while the hub is away, so the position is untrusted from the moment it drops
    // (position() is null, viewers fall back to the legacy state frame) until the hub answers the re-SUB with a full.
    for (const channel of this.channels.values()) { channel.awaitingFull = true; channel.lastSnapshotAt = 0; this.dropSvcsnap(channel); }
  }

  // G8L-211 PK-N5 1b: one service snapshot, put back together. Its parts come back to back (Native publishes all of them in one
  // pass), so a part out of order, another sid, a timeout or a body that is not this character's JSON object is lost, never
  // half: the consumer gets {type:'svcsnap', body} or {type:'svcsnap', lost}. The same owner checks as the other side frames.
  handleSvcsnap(channel, event) {
    if (!validSvcsnap(event) || channel.awaitingFull || channel.gone || event.epoch !== channel.epoch) { this.metrics.dropped += 1; return; }
    const kind = event.serviceKind, head = { type: 'svcsnap', cid: channel.cid, epoch: event.epoch, serviceKind: kind, sid: event.sid, rev: event.rev, gen: event.gen, ts: event.ts };
    const lost = (bytes, sid = event.sid) => { this.metrics.svcsnapLost += 1; this.emit({ ...head, sid, lost: bytes }); };
    channel.svc ??= new Map();
    let partial = channel.svc.get(kind);
    if (partial && (partial.sid !== event.sid || event.part !== partial.chunks.length + 1)) { this.clearTimer(partial.timer); channel.svc.delete(kind); lost(0, partial.sid); partial = null; }
    if (event.parts === 0) { lost(event.lost); return; }
    if (!partial) {
      if (event.part !== 1) { lost(0); return; }
      partial = { sid: event.sid, parts: event.parts, chunks: [], timer: null };
      channel.svc.set(kind, partial);
      if (event.parts > 1) partial.timer = this.setTimer(() => { if (channel.svc?.get(kind) === partial) { channel.svc.delete(kind); lost(0); } }, this.svcsnapTimeoutMs);
    }
    if (event.parts !== partial.parts) { this.clearTimer(partial.timer); channel.svc.delete(kind); lost(0); return; }
    partial.chunks.push(event.d);
    if (partial.chunks.length < partial.parts) return;
    this.clearTimer(partial.timer);
    channel.svc.delete(kind);
    let body = null;
    try { body = expandServiceBody(JSON.parse(Buffer.from(partial.chunks.join(''), 'base64').toString('utf8'))); } catch {}
    if (!isObject(body) || body.charId !== channel.cid || body.serviceKind !== kind) { lost(0); return; }
    this.metrics.svcsnaps += 1;
    this.emit({ ...head, body });
  }

  // Partial snapshots of a channel that ends or can no longer be trusted: dropped unsent (their timers too).
  dropSvcsnap(channel) {
    for (const partial of channel.svc?.values() ?? []) this.clearTimer(partial.timer);
    channel.svc?.clear();
  }

  emit(event) { for (const listener of this.listeners) listener(event); }

  resync(channel, reason, expected, got) {
    channel.awaitingFull = true;
    this.dropSvcsnap(channel);
    channel.ring = [];
    this.emit({ type: 'resync', cid: channel.cid, epoch: channel.epoch, expected, got, reason });
  }

  // The character is not on the map-server: nothing to forward until the hub sends a full again (Native sends it by itself
  // once the character is resident). r tells the browser why: NOT_RESIDENT (not loaded yet) or FORGET (it left).
  handleGone(channel, event) {
    if (channel.epoch === event.epoch && event.seq <= channel.seq) { this.metrics.dropped += 1; return; }
    this.metrics.events += 1;
    const r = typeof event.r === 'string' && event.r ? event.r : undefined;
    Object.assign(channel, { awaitingFull: true, gone: true, goneReason: r, epoch: event.epoch, seq: event.seq, ring: [] });
    this.dropSvcsnap(channel);
    this.emit({ type: 'gone', cid: channel.cid, epoch: event.epoch, seq: event.seq, r });
  }

  handle(event) {
    const channel = isObject(event) ? this.channels.get(Number(event.cid)) : null;
    // Sight has its own owner/base/ss lifecycle; never cache it or spend state seq.
    if (channel && event.v === 1 && event.t === 'sight') {
      this.emit({ ...event, type: 'sight', cid: channel.cid });
      return;
    }
    // Combat has its own epoch/base/cs tracker, including before a state full or after gone.
    if (channel && event.v === 1 && event.t === 'combat') {
      this.emit({ ...event, type: 'combat', cid: channel.cid });
      return;
    }
    if (channel && event.v === 1 && event.t === 'svcsnap') { this.handleSvcsnap(channel, event); return; }
    if (channel && event.t === 'command') {
      if (!validCommandFrame(event, channel.cid)) { this.metrics.droppedCommands += 1; return; }
      this.metrics.commandEvents += 1;
      this.emit({ ...event, type: 'command', cid: channel.cid });
      return;
    }
    // TODO(#55): reserved auxiliary Native push contract. These events do not
    // advance the full/delta sequence. No DB projection is fetched for them.
    if (channel && event.v === 1 && ['social', 'voice', 'gameplay', 'service', 'mail', 'diary'].includes(event.t)) {
      if (channel.awaitingFull || channel.gone || event.epoch !== channel.epoch) { this.metrics.dropped += 1; return; }
      if (event.t === 'service' && event.serviceKind === 'GACHA') {
        if (!validGachaHint(event)) { this.metrics.dropped += 1; return; }
        this.metrics.gachaHints += 1;
      }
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
      // A full older than what the relay already applied (same epoch) is stale.
      if (channel.epoch === event.epoch && (event.seq < channel.seq || (channel.gone && event.seq === channel.seq))) { this.metrics.dropped += 1; return; }
      // inStep: same epoch and no full awaited, so a consumer's bag still belongs to this channel (a map-change full carries no
      // inv.d; Native inventory_feed / set_resync_handler). A sequence fact only: the relay keeps no slot.
      const inStep = channel.epoch === event.epoch && !channel.awaitingFull;
      channel.epoch = event.epoch;
      channel.seq = event.seq;
      channel.awaitingFull = false;
      channel.gone = false;
      channel.ring = [];
      // Viewers get the full as Native sent it; the per-key times are computed here, never stored.
      const changedAt = Object.fromEntries(Object.keys(event.f).map(key => [key, now]));
      const sentAt = Object.fromEntries(Object.keys(event.f).map(key => [key, sent]));
      this.emit({ type: 'full', cid: channel.cid, epoch: event.epoch, seq: event.seq, ts: event.ts, reason: event.r ?? 'native', f: event.f, updatedAt: now, changedAt, sentAt, inStep });
      return;
    }
    if (channel.gone) {
      // Logout: Native sends gone NOT_RESIDENT, the closing PHASE as the next seq (r=RELEASED, resident:false), then gone
      // FORGET. Only that next-seq closing delta is forwarded as it is; a full is still awaited. Any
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
    channel.seq = event.seq;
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
// 39110 (the retired command wake port, G8L-211 PK-N1) and 39111 (RESULT_WAKE, UDP on the dashboard) belong to other channels;
// a hub port equal to those or to the configured result wake port is refused instead of colliding.
export const RESERVED_WAKE_PORTS = Object.freeze([39110, 39111]);

export function createPaNotifyRelayFromEnv(env = process.env, options = {}) {
  const port = /^\d+$/.test(String(env.PERSISTENT_AGENT_EVENT_PORT ?? '')) ? Number(env.PERSISTENT_AGENT_EVENT_PORT) : 0;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) return null;
  const taken = [...RESERVED_WAKE_PORTS, Number(env.PERSISTENT_AGENT_RESULT_WAKE_PORT)];
  if (taken.includes(port)) {
    (options.warn ?? console.warn)(`PA_NOTIFY_PORT_COLLISION PERSISTENT_AGENT_EVENT_PORT=${port} collides with a wake port; relay disabled`);
    return null;
  }
  const transport = new TcpHubTransport({ host: env.PA_NOTIFY_HOST || '127.0.0.1', port, askCaps: env.PERSISTENT_AGENT_MOVE_DIRECT === '1', ...options });
  transport.start();
  return new PaNotifyRelay({ transport });
}
