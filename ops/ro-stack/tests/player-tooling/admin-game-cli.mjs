#!/usr/bin/env node
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {Transform} from 'node:stream';
import {pathToFileURL} from 'node:url';
import {GameClient} from './lib/game-client.mjs';
import {AdminAudit, credentialSafe} from './lib/admin-audit.mjs';
import {COMMAND_TABLE} from '../../command-table.mjs';
import {LOCAL_ADMIN_CLI, playerCommandSpec} from '../../local-admin-player-session.mjs';
const errorCode = error => /^(?:[A-Z][A-Z_]{1,95}|player_command_invalid)$/.test(error?.message) ? error.message : 'CLI_ERROR';
const reasonCode = data => {
  const code = data?.reasonCode ?? data?.code ?? data?.error;
  return typeof code === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,95}$/.test(code) ? code : null;
};
export class AdminGameClient extends GameClient {
  constructor(options = {}) {
    let url; try {url = new URL(options.origin);} catch {throw Error('ORIGIN_REQUIRED');}
    if (!['127.0.0.1', '[::1]'].includes(url.hostname)) throw Error('ORIGIN_REQUIRED');
    super(options);
    if (!options.journal) throw Error('AUDIT_REQUIRED');
    if (typeof options.job !== 'string' || options.job.trim().length < 3 || options.job.length > 256) throw Error('JOB_REQUIRED');
    this.journal = options.journal; this.job = options.job;
  }
  verifySession(account) {
    if (account?.accountId !== this.identity.accountId || account?.characterId !== this.identity.charId || account?.username !== this.identity.username)
      throw Error('SESSION_IDENTITY_MISMATCH');
  }
  loginEvent() {return {event: 'login', actorAdminId: this.identity.actorAdminId, charId: this.identity.charId, profile: LOCAL_ADMIN_CLI};}
  operation(command, args, charId = this.identity?.charId ?? null) {
    return this.journal.start({actorAdminId: command === 'login' ? null : this.identity?.actorAdminId ?? null, job: this.job, charId,
      command, args, operationId: randomUUID(), commandId: command === 'command.abandon' && typeof args?.commandId === 'string' &&
        /^[A-Za-z0-9_-]{1,96}$/.test(args.commandId) ? args.commandId : randomUUID()});
  }
  async login(charId, token) {
    const op = this.operation('login', {effectiveCharId: Number(charId), reason: this.job}, Number(charId));
    let sent = false;
    try {
      if (!Number.isSafeInteger(Number(charId)) || Number(charId) <= 0 || !token || token.length > 4096) throw Error('CREDENTIALS_REQUIRED');
      const result = await this.connect(async requireCurrent => {
        op.write({event: 'send', status: 'SENT'}); sent = true;
        const response = await this.request('/api/admin/local-player-sessions', {method: 'POST',
          headers: {'x-ro-local-admin-token': token}, body: JSON.stringify(op.meta.args)});
        const data = await this.readJson(response); requireCurrent();
        const session = data.supportSession;
        if (!response.ok) {
          const refused = response.status >= 400 && response.status < 500 && ![408, 425, 429].includes(response.status);
          op.write({event: 'admission', status: refused ? 'REFUSED' : 'UNKNOWN', httpStatus: response.status, reasonCode: reasonCode(data)});
          sent = !refused; throw Error(refused ? 'LOGIN_REFUSED' : 'LOGIN_UNCERTAIN');
        }
        if (session?.createdFrom !== LOCAL_ADMIN_CLI || session.effectiveCharId !== Number(charId) ||
            !Number.isSafeInteger(session.effectiveAccountId) || session.effectiveAccountId <= 0 ||
            !/^[A-Za-z0-9._:@+-]{1,128}$/.test(session.actorAdminId ?? '') || typeof session.effectiveUsername !== 'string') throw Error('SESSION_REQUIRED');
        if (JSON.stringify(session).includes(token)) throw Error('SESSION_REQUIRED');
        op.meta.actorAdminId = session.actorAdminId;
        op.write({event: 'admission', status: 'ACCEPTED', httpStatus: response.status});
        this.acceptSession(response, {accountId: session.effectiveAccountId, charId: session.effectiveCharId,
          username: session.effectiveUsername, actorAdminId: session.actorAdminId});
      });
      op.write({event: 'result', status: 'CONNECTED'}); return result;
    } catch (e) {op.write({event: 'result', status: sent ? 'UNKNOWN' : 'REFUSED', reasonCode: errorCode(e)}); throw e;}
    finally {op.release();}
  }
  checking(commandId) {
    const op = this.pendingAudit;
    if (!this.closed && op?.meta.commandId === commandId && !op.checked) {
      op.checked = true;
      try {op.write({event: 'checking', status: 'CHECKING'});} catch (e) {this.auditFailure = e; this.close('AUDIT_FAILED'); return;}
    }
    super.checking(commandId);
  }
  async command(id, args = {}) {
    const op = this.operation(id, args);
    let stop, timer, sent = false, httpDone = true, commandDone = false;
    const release = () => {if (httpDone && commandDone) op.release();};
    const result = row => {
      let safe = credentialSafe(row);
      try {op.write({event: 'result', ...safe});} catch (e) {
        if (e.message !== 'AUDIT_RECORD_TOO_LARGE') throw e;
        safe = {commandId: row.commandId, charId: row.charId, status: row.status, reasonCode: row.reasonCode, lost: 1, detail: 'RESULT_TOO_LARGE'};
        op.write({event: 'result', ...safe});
      }
      this.emit({event: 'result', ...safe}); return safe;
    };
    try {
      credentialSafe(args, true);
      if (!args || Array.isArray(args) || typeof args !== 'object') throw Error('ARGUMENTS_REQUIRED');
      if (Buffer.byteLength(JSON.stringify(args)) > 8192) throw Error('INPUT_TOO_LARGE');
      if (this.closed || !this.delta?.hasFull() || this.delta.goneReason() || !this.delta.behavior(this.identity?.charId)) throw Error('NOT_CONNECTED');
      if (this.commandBusy || this.httpBusy) throw Error('COMMAND_PENDING');
      const spec = playerCommandSpec(id, this.identity.charId, args), row = COMMAND_TABLE.find(r => r.id === id);
      const commandId = op.meta.commandId, charId = this.identity.charId, bus = this.sd.commands;
      const body = {...spec.body, commandId, ...(id === 'travel.town' ? {requestId: commandId} : {})};
      op.meta.args = body;
      stop = new AbortController(); const signal = AbortSignal.any([stop.signal, this.life.signal]);
      this.commandBusy = true; this.currentCommandId = commandId; this.pendingAudit = op;
      // Register the real browser command observer before the HTTP send. No replay/read/resend.
      const waiting = bus.wait(commandId, {charId, timeoutMs: null, signal});
      let admit;
      const admission = new Promise(resolve => {admit = resolve;});
      timer = setTimeout(() => this.checking(commandId), this.deadlineMs);
      op.write({event: 'send', status: 'SENT'}); sent = true; httpDone = false; this.httpBusy = true;
      this.admissionTask = this.request(spec.path, {method: spec.method, body: JSON.stringify(body)}).then(async response => {
        const data = await this.readJson(response);
        httpDone = true; this.httpBusy = false;
        const status = response.ok ? 'ACCEPTED' : response.status >= 400 && response.status < 500 && ![408, 425, 429].includes(response.status) ? 'REFUSED' : 'UNKNOWN';
        const receipt = {event: 'admission', commandId, status, httpStatus: response.status, reasonCode: reasonCode(data)};
        op.write(receipt); this.emit(receipt);
        // Native is authoritative even if its terminal crossed a later HTTP refusal.
        if (bus.isTerminal(bus.latest(commandId))) return;
        if (status === 'REFUSED') admit({commandId, charId, status: 'REFUSED', reasonCode: receipt.reasonCode});
        else if (response.ok && response.status !== 202 && row.kind === 'web')
          admit({commandId, charId, status: 'HTTP_COMPLETED', response: credentialSafe(data)});
      }).catch(e => {
        if (errorCode(e).startsWith('AUDIT_')) {this.auditFailure = e; this.close('AUDIT_FAILED');}
        else if (!signal.aborted) this.checking(commandId);
      }).finally(() => {httpDone = true; this.httpBusy = false; release();});
      const settled = await Promise.race([waiting, admission]);
      if (this.auditFailure) throw this.auditFailure;
      const terminal = bus.latest(commandId);
      return result(bus.isTerminal(terminal) ? terminal : settled ?? {commandId, charId, status: 'UNKNOWN', reasonCode: 'DISCONNECTED'});
    } catch (e) {
      if (!this.auditFailure) result({commandId: op.meta.commandId, status: sent ? 'UNKNOWN' : 'REFUSED', reasonCode: errorCode(e)});
      throw e;
    } finally {
      clearTimeout(timer); stop?.abort();
      if (this.pendingAudit === op) {this.pendingAudit = null; this.commandBusy = false;}
      commandDone = true; release();
    }
  }
}

export async function runAdminGameCli({input = process.stdin, output = process.stdout, env = process.env} = {}) {
  let client, journal, lines, stopped = false, bytes = 0;
  const shutdown = () => {client?.close(); lines?.close(); input.unpipe(bounded);};
  const emit = row => {
    if (stopped) return;
    const text = JSON.stringify(credentialSafe(row)) + '\n';
    if ((output.writableLength ?? 0) + Buffer.byteLength(text) > 256 * 1024 || Buffer.byteLength(text) > 64 * 1024) {
      stopped = true; shutdown(); output.end('{"event":"disconnected","code":"OUTPUT_BACKPRESSURE","lost":1}\n');
    } else output.write(text);
  };
  const bounded = new Transform({transform(chunk, encoding, callback) {
    for (const byte of chunk) {bytes = byte === 10 ? 0 : bytes + 1; if (bytes > 8192) return callback(Error('INPUT_TOO_LARGE'));}
    callback(null, chunk);
  }});
  const inputFailure = () => {emit({event: 'error', code: 'INPUT_TOO_LARGE'}); stopped = true; shutdown();};
  bounded.on('error', inputFailure);
  process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown);
  try {
    journal = new AdminAudit(env.G211_ADMIN_AUDIT);
    lines = createInterface({input: input.pipe(bounded), crlfDelay: Infinity, terminal: false});
    lines.on('error', inputFailure);
    for await (const line of lines) {
      if (stopped) break;
      let delegated = false, command;
      try {
        const match = line.trim().match(/^(\S+)(?:\s+(.*))?$/); if (!match) continue;
        const rest = match[2] ?? ''; command = match[1];
        if (command === 'quit' && !rest) break;
        if (command === 'audit') {for (const record of journal.query(rest ? Number(rest) : 100)) emit({event: 'audit', record});}
        else if (command === 'help') emit({event: 'help', commands: ['login <charId>', 'cmd <COMMAND_TABLE id> <JSON object>', 'audit [1..100]', 'quit'], ids: COMMAND_TABLE.map(r => r.id)});
        else if (command === 'login') {
          client ??= new AdminGameClient({origin: env.G211_GAME_ORIGIN, journal, job: env.G211_ADMIN_JOB, emit});
          delegated = true; await client.login(Number(rest), env.RO_LOCAL_ADMIN_TOKEN);
        } else if (command === 'cmd') {
          if (!client) throw Error('NOT_CONNECTED');
          const parts = rest.match(/^(\S+)(?:\s+([\s\S]*))?$/);
          if (!parts) throw Error('ARGUMENTS_REQUIRED');
          const id = parts[1], args = JSON.parse(parts[2] || '{}');
          delegated = true; await client.command(id, args);
        } else throw Error('UNKNOWN_ACTION');
      } catch (e) {
        if (!delegated && !['audit', 'help'].includes(command) && !errorCode(e).startsWith('AUDIT_')) {
          const op = journal.start({actorAdminId: null, job: env.G211_ADMIN_JOB ?? null, charId: null,
            command: command === 'login' ? 'login' : 'cli.input', args: {}, commandId: randomUUID()});
          try {op.write({event: 'result', status: 'REFUSED', reasonCode: errorCode(e)});} finally {op.release();}
        }
        emit({event: 'error', code: errorCode(e)}); if (errorCode(e).startsWith('AUDIT_')) {stopped = true; break;}
      }
    }
  } catch (e) {emit({event: 'error', code: errorCode(e)});}
  finally {
    shutdown(); await client?.admissionTask; journal?.close();
    process.removeListener('SIGINT', shutdown); process.removeListener('SIGTERM', shutdown);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runAdminGameCli();
