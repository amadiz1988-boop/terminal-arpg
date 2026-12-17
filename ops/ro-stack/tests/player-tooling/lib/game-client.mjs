import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {parse} from 'parse5';
import {randomUUID} from 'node:crypto';
import {clientDeclaration, createHeadlessClient} from './headless-client.mjs';
import {testPlayerIdentity} from '../../../account-is-test-login.mjs';
import {settledTravelRow} from '../../../dashboard/manual-travel-settled.mjs';
import { playerPageSource } from '../../../../../scripts/lib/player-page-source.mjs';

const dashboard = new URL('../../../dashboard/', import.meta.url);
const appSource = playerPageSource();
const labels = ['afkStatusSupplyPhases', 'afkStatusSupplyStages', 'afkStatusLabel'];
const labelSource = labels.map(name => clientDeclaration(appSource, name)).join('\n');
const requiredScripts = new Set(['skill-family.js', 'state-delta.js', 'command-tracking.js', 'state-delta-commands.js']);
const scripts = [];
// The browser entry owns ordering; keep only the CLI's DOM-free dependencies.
const collectScripts = node => {
  if (node.tagName === 'script' && !node.attrs.some(attr => attr.name === 'type' && attr.value === 'module')) {
    const src = node.attrs.find(attr => attr.name === 'src')?.value;
    const name = src?.match(/^\/([^/?#]+\.js)(?:\?[^#]*)?$/)?.[1];
    if (requiredScripts.has(name)) scripts.push({name, source: readFileSync(new URL(name, dashboard), 'utf8')});
  }
  for (const child of node.childNodes ?? []) collectScripts(child);
};
collectScripts(parse(readFileSync(new URL('index.html', dashboard), 'utf8')));
if (scripts.length !== requiredScripts.size || new Set(scripts.map(script => script.name)).size !== requiredScripts.size)
  throw Error('CLI_DASHBOARD_SCRIPTS_REQUIRED');
const safeOrigin = value => {
  const url = new URL(value);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      !(url.protocol === 'https:' || url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
    throw Error('ORIGIN_REQUIRED');
  return url.origin;
};
const summary = (row, sd) => row ? {commandId: row.commandId, status: row.status,
  reason: sd.knownReasonText(row.reasonCode) ?? (sd.commands.isTerminal(row) ? '指令已結案' : '結果確認中')} : null;

// Bound the existing browser SSE parser's input; do not implement another parser.
function boundedBody(body, signal, maxBytes = 128 * 1024) {
  let bytes = 0, newline = false;
  return body.pipeThrough(new TransformStream({transform(chunk, controller) {
    for (const byte of chunk) {
      if (++bytes > maxBytes) throw Error('PUSH_TOO_LARGE');
      if (byte === 10) {
        if (newline) bytes = 0;
        newline = true;
      } else if (byte !== 13) newline = false;
    }
    controller.enqueue(chunk);
  }}), {signal});
}

export class GameClient {
  constructor({origin, fetcher = fetch, emit = () => {}, deadlineMs = 60_000, watchdogMs = 30_000} = {}) {
    this.origin = safeOrigin(origin);
    this.fetcher = fetcher;
    this.emit = emit;
    this.deadlineMs = deadlineMs;
    this.watchdogMs = watchdogMs;
    this.closed = true;
    this.state = null;
    this.currentCommandId = null;
    this.observedCommandId = null;
    const client = createHeadlessClient(labelSource, {declarations: labels, bindings: {TextDecoder}});
    for (const {name, source} of scripts) vm.runInContext(source, client.context, {timeout: 1000, filename: name});
    this.headless = client;
    this.sd = client.context.StateDelta;
  }
  async request(path, options = {}) {
    const url = new URL(path, this.origin);
    if (url.origin !== this.origin || url.username || url.password) throw Error('ORIGIN_REQUIRED');
    const headers = new Headers(options.headers), method = (options.method ?? 'GET').toUpperCase();
    if (this.cookie) headers.set('cookie', this.cookie);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      headers.set('origin', this.origin);
      headers.set('content-type', 'application/json');
      if (this.token) headers.set('x-state-token', this.token);
    }
    return this.fetcher(url.href, {...options, method, headers, redirect: 'error',
      signal: AbortSignal.any([this.life.signal, options.signal ?? AbortSignal.timeout(15_000)])});
  }
  async readJson(response) {
    const reader = response.body.getReader(), chunks = []; let size = 0;
    try {
      for (;;) {
        const {value, done} = await reader.read(); if (done) break;
        size += value.length; if (size > 64 * 1024) throw Error('RESPONSE_TOO_LARGE');
        chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } finally {await reader.cancel().catch(() => {}); reader.releaseLock();}
  }
  acceptSession(response, identity) {
    const cookie = response.headers.getSetCookie?.().find(value => value.startsWith('ro_session='));
    if (!cookie || !/^ro_session=[A-Za-z0-9_-]+;/.test(cookie)) throw Error('SESSION_REQUIRED');
    this.cookie = cookie.split(';')[0];
    this.identity = identity;
  }
  verifySession(account) {
    if (account?.accountId !== this.identity.accountId || account?.characterId !== this.identity.charId || account?.username !== this.identity.username)
      throw Error('TEST_PLAYER_REQUIRED');
  }
  loginEvent() {return {event: 'login', accountId: this.identity.accountId, charId: this.identity.charId, isTest: true};}
  async login(username, password) {
    if (!this.closed || this.loginBusy) throw Error('ALREADY_CONNECTED');
    if (!/^[A-Za-z0-9_]{4,23}$/.test(username) || !password) throw Error('CREDENTIALS_REQUIRED');
    return this.connect(async requireCurrent => {
      const response = await this.request('/api/account', {method: 'POST', body: JSON.stringify({username, password, testOnly: true})});
      if (!response.ok) throw Error('LOGIN_REFUSED');
      const data = await this.readJson(response);
      requireCurrent();
      if (!testPlayerIdentity(data.testIdentity, username) || data.account?.accountId !== data.testIdentity.accountId)
        throw Error('TEST_PLAYER_REQUIRED');
      this.acceptSession(response, data.testIdentity);
    });
  }
  async connect(authenticate) {
    if (!this.closed || this.loginBusy) throw Error('ALREADY_CONNECTED');
    this.closed = false;
    this.loginBusy = true;
    this.commandBusy = false;
    this.identity = null;
    this.state = null;
    this.delta = null;
    this.currentCommandId = null;
    this.observedCommandId = null;
    this.sd.commands = this.sd.createCommandBus({keep: 64});
    const life = this.life = new AbortController();
    const current = () => this.life === life && !life.signal.aborted;
    const requireCurrent = () => {if (!current()) throw Error('NOT_CONNECTED');};
    this.whenClosed = new Promise(resolve => { this.didClose = resolve; });
    try {
      await authenticate(requireCurrent);
      requireCurrent();
      const session = await this.request('/api/session?view=entry');
      if (!session.ok) throw Error('SESSION_REQUIRED');
      const account = (await this.readJson(session)).account;
      requireCurrent();
      this.verifySession(account);
      this.token = randomUUID();
      const baseline = new Promise((resolve, reject) => {this.baseline = {resolve, reject};});
      const initialTimer = setTimeout(() => {if (current()) this.close('NATIVE_BASELINE_UNAVAILABLE');}, 15_000);
      this.delta = this.sd.createDeltaClient({getState: () => this.state, fullState() {},
        apply: (partial, meta) => {
          if (meta?.type === 'full' || meta?.type === 'gone') this.state = null;
          this.state = {...this.state, ...partial, character: {...this.state?.character, ...partial.character},
            derived: {...this.state?.derived, ...partial.derived}};
        }, reconnect: () => {if (current()) this.close('PUSH_GAP', 1);}});
      this.stream = new this.sd.StateEventSource(`/api/state-stream?delta=1&token=${this.token}`, {fetcher: async (path, options) => {
        requireCurrent();
        const response = await this.request(path, {...options, signal: life.signal});
        requireCurrent();
        return response.ok ? new Response(boundedBody(response.body, life.signal), {status: response.status, headers: response.headers}) : response;
      }});
      for (const type of ['full', 'delta', 'gone', 'heartbeat', 'resync', 'command', 'taken', 'reject', 'degraded'])
        this.stream.addEventListener(type, event => {if (current()) this.receive(type, event);});
      this.stream.addEventListener('error', () => {if (current()) this.close('PUSH_CLOSED', 1);});
      try { await baseline; } finally { clearTimeout(initialTimer); this.baseline = null; }
      requireCurrent();
      this.emit(this.loginEvent());
      return this.status();
    } catch (error) {if (this.life === life) this.close(); throw error;}
    finally {this.loginBusy = false;}
  }
  receive(type, event) {
    if (this.closed) return;
    try {
      const data = JSON.parse(event.data);
      if (['taken', 'reject', 'degraded'].includes(type)) {this.close('PUSH_UNAVAILABLE', 1); return;}
      const cid = Number(data.cid ?? data.characterId);
      if (Number.isFinite(cid) && cid !== this.identity.charId) {this.close('PUSH_IDENTITY_MISMATCH', 1); return;}
      if (Number(data.lost) > 0) {this.close('PUSH_LOST', Number(data.lost)); return;}
      clearTimeout(this.watchdog);
      this.watchdog = setTimeout(() => this.close('PUSH_SILENT', 1), this.watchdogMs);
      if (type === 'command') {
        if (Number(data.characterId) !== this.identity.charId || Number(data.command?.charId) !== this.identity.charId) return;
        if (this.sd.commands.deliver(data)) this.observedCommandId = data.command.commandId;
      } else {
        const result = this.delta.handle(type, data);
        if (result === 'full') this.baseline?.resolve();
        if (['dup', 'ignored', 'wait'].includes(result)) return;
      }
      if (!this.closed) this.emit({event: 'push', type, ...this.status()});
    } catch {this.close('PUSH_INVALID', 1);}
  }
  nativeStamp() {
    const id = this.delta?.lastId(), at = id?.lastIndexOf(':');
    return id ? {epoch: id.slice(0, at), seq: Number(id.slice(at + 1))} : {epoch: null, seq: null};
  }
  status() {
    const available = !this.closed && this.delta?.hasFull() && !this.delta.goneReason();
    const behavior = available ? this.delta.behavior(this.identity.charId) : null;
    const character = this.state?.character;
    return {charId: this.identity?.charId ?? null, ...(available ? this.nativeStamp() : {epoch: null, seq: null}),
      nativeId: available ? this.delta.lastId() : null,
      state: behavior ? this.headless.call('afkStatusLabel', behavior) : null,
      reason: behavior ? this.sd.knownReasonText(behavior.derived?.standbyReason?.code) ?? null : '即時狀態不可用',
      map: available ? character?.map ?? null : null,
      hp: available ? [character?.hp ?? null, character?.maxHp ?? null] : null,
      sp: available ? [character?.sp ?? null, character?.maxSp ?? null] : null,
      command: summary(this.sd.commands.latest(this.observedCommandId ?? this.currentCommandId), this.sd),
      pendingCommandId: this.commandBusy ? this.currentCommandId : null};
  }
  checking(commandId) {
    if (!this.closed && commandId === this.currentCommandId && this.commandBusy)
      this.emit({event: 'checking', commandId, message: '結果確認中，繼續等候推送'});
  }
  async command(action) {
    if (this.closed || !this.delta?.hasFull() || this.delta.goneReason() || !this.delta.behavior(this.identity?.charId)) throw Error('NOT_CONNECTED');
    if (!testPlayerIdentity(this.identity)) throw Error('TEST_PLAYER_REQUIRED');
    const aliases = {'開始掛機': 'start', '停止': 'stop', '回世界樹': 'tree', '補給': 'supply'};
    action = aliases[action] ?? action;
    if (action === 'supply') throw Error('MANUAL_SUPPLY_UNAVAILABLE');
    if (!['start', 'stop', 'tree'].includes(action)) throw Error('UNKNOWN_ACTION');
    if (this.commandBusy) throw Error('COMMAND_PENDING');
    const live = this.sd.commands.live(this.identity.charId);
    if (action === 'tree' && live?.gone !== true && live?.map === 'g8l_hub' && live?.mode === 'PERSISTENT_IDLE') {
      this.emit({event: 'noop', action, message: '已在世界樹待機', ...this.nativeStamp()});
      return null;
    }
    this.commandBusy = true;
    const commandId = randomUUID(), charId = this.identity.charId;
    this.currentCommandId = commandId;
    const life = this.life, bus = this.sd.commands;
    const waiter = new AbortController(), signal = AbortSignal.any([waiter.signal, life.signal]);
    // Same live-field join as world-tree-return; a command row is not required for arrival.
    const waiting = action === 'tree' ? bus.waitJoin(commandId, (row, live) =>
      (bus.isTerminal(row) && row.status !== 'CONFIRMED') ||
      (live?.gone !== true && live?.map === 'g8l_hub' && live?.mode === 'PERSISTENT_IDLE'),
    {charId, timeoutMs: null, signal}).then(join => join && (bus.isTerminal(join.command) ? join.command : {commandId, charId, status: 'ARRIVED'}))
      : bus.wait(commandId, {charId, timeoutMs: null, signal});
    const timer = setTimeout(() => this.checking(commandId), this.deadlineMs);
    try {
      this.emit({event: 'submitted', commandId, action});
      const path = action === 'tree' ? '/api/world-map-teleport' : '/api/automation';
      const body = action === 'tree' ? {mapId: 'g8l_hub', requestId: commandId, commandId} : {action, commandId};
      let refused;
      const refusal = new Promise(resolve => {refused = () => resolve(null);});
      // Observe before sending. A pushed terminal may precede even the HTTP headers.
      void this.request(path, {method: 'POST', body: JSON.stringify(body),
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)])}).then(async response => {
        if (signal.aborted) return;
        const data = await response.json();
        if (signal.aborted) return;
        if (!response.ok) {
          const settled = action === 'tree' ? settledTravelRow({payload: data}, commandId, charId) : null;
          const definitive = response.status >= 400 && response.status < 500 && ![408, 425, 429].includes(response.status) &&
            /^[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+$/.test(String(data.code ?? data.error ?? ''));
          this.emit({event: 'admission', commandId, httpStatus: response.status,
            outcome: settled ? bus.outcome(settled) : definitive ? 'REFUSED' : 'CHECKING',
            reason: this.sd.knownReasonText(settled?.reasonCode ?? data.code ?? data.error) ?? null,
            message: settled ? '伺服器已結束本次請求；不代表已抵達' : definitive ? '伺服器未受理指令' : '受理結果未定，繼續等候推送'});
          if (settled || definitive) refused();
        } else {
          // Never turn the HTTP receipt into completion; Native's pushed result wins.
          if (data.settled === 'noop' || data.reason === 'ALREADY_ON_TARGET_MAP') {
            this.emit({event: 'noop', commandId, message: '目前不需要此操作'});
            refused(); return;
          }
          this.emit({event: 'accepted', commandId, httpStatus: response.status});
        }
      }).catch(() => {if (!signal.aborted) this.checking(commandId);});
      const row = await Promise.race([waiting, refusal]);
      if (!row || signal.aborted || this.life !== life) return null;
      const result = {...(row.status === 'ARRIVED' ? {commandId, status: 'ARRIVED', reason: '已抵達世界樹'} : summary(row, this.sd)),
        ...this.nativeStamp(), commandSeq: row.seq ?? null};
      this.emit({event: row.status === 'ARRIVED' ? 'arrival' : 'result', ...result});
      return result;
    } finally {clearTimeout(timer); waiter.abort(); if (this.life === life) this.commandBusy = false;}
  }
  async watch(seconds = 30) {
    if (this.closed) throw Error('NOT_CONNECTED');
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 3600) throw Error('WATCH_SECONDS_INVALID');
    this.emit({event: 'watch', ...this.status()});
    let timer;
    try {await Promise.race([this.whenClosed, new Promise(resolve => {timer = setTimeout(resolve, seconds * 1000);})]);}
    finally {clearTimeout(timer);}
    this.emit({event: 'watch_end'});
  }
  close(reason = null, lost = 0) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.watchdog);
    this.stream?.close();
    this.life?.abort();
    this.cookie = null;
    this.token = null;
    this.baseline?.reject(Error('NATIVE_BASELINE_UNAVAILABLE'));
    this.didClose?.();
    if (reason) this.emit({event: 'disconnected', code: reason, lost});
  }
}
