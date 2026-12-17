import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { commandWriteGrant, enqueueCommand, withRegisteredCommand, createSessionCapabilityCache } from './command-gate-runtime.mjs';
import { allocationPayload } from '../../ops/ro-stack/command-admission.mjs';
import { activeRequestIntent } from '../../ops/ro-stack/command-request-intent.mjs';
import { buildCommandView } from '../../ops/ro-stack/command-result-push.mjs';
import { SERVER_AGENT_OWNER } from '../../ops/ro-stack/persistent-agent/web-canary.mjs';
import { TcpHubTransport, PaNotifyRelay } from '../../ops/ro-stack/pa-notify-relay.mjs';
import { createCommandWakeNotifier } from '../../ops/ro-stack/persistent-agent/command-wakeup.mjs';

export function channel({ connected = true } = {}) {
  const writes = [], timers = [];
  let opens = 0;
  const socket = Object.assign(new EventEmitter(), {
    write: line => { writes.push(line); return true; }, destroy() { this.emit('close'); },
  });
  const transport = new TcpHubTransport({ port: 1, connect: () => { opens++; return socket; },
    clock: () => 1000, setTicker: callback => { timers.push(callback); return callback; }, clearTicker() {},
    setTimer: callback => { timers.push(callback); return callback; }, clearTimer() {}, random: () => 0 });
  const relay = new PaNotifyRelay({ transport, clock: () => 1000, setTimer: () => assert.fail('no relay retry'), clearTimer() {} });
  transport.start();
  if (connected) { transport.subscribe(7, 'owner'); socket.emit('connect'); writes.length = 0; }
  const notify = createCommandWakeNotifier({ relay: () => relay });
  return { transport, relay, socket, writes, notify, timers, opens: () => opens };
}

// G8L-211 PK-N1: `insert` runs inside the INSERT call (before it settles); queueFull makes the failure a pool queue-full.
export async function dashboardQueue(notify, { affected = '1\t301', failInsert = false, queueFull = false, insert = async () => {},
  readAdmission = async () => ({ status: 'QUEUED' }) } = {}) {
  const source = readFileSync(new URL('../../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const start = source.indexOf('function buildAgentCommandInsertSql(');
  const end = source.indexOf('\nawait sql(`CREATE TABLE IF NOT EXISTS web_sessions (', start);
  assert.ok(start >= 0 && end > start);
  const account = { accountId: 1, characterId: 7 }, calls = [];
  const sessionCapabilities = createSessionCapabilityCache({ load: () => ({ controlOwner: SERVER_AGENT_OWNER,
    ownershipState: SERVER_AGENT_OWNER, resident: true, rolloutAllowed: true }) });
  await sessionCapabilities.connect(account);
  class HttpError extends Error { constructor(statusCode, message) { super(message); this.statusCode = statusCode; } }
  const queue = runInNewContext(source.slice(start, end) + '\nqueueOwnershipCommand', {
    HttpError, createHash, randomUUID, recordRolloutEvent: async () => {}, activeRequestIntent, buildCommandView, commandWriteGrant, enqueueCommand,
    allocationPayload, SERVER_AGENT_OWNER, sessionCapabilities, escapeSql: String,
    ownershipActions: new Set(['allocate_stat_point']), rolloutGatedActions: new Set(),
    commandIdPattern: /^[0-9a-f-]{36}$/, AUCTION_ACTIONS: {}, CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(), VOICE_ACTION: 'send_voice',
    isKafraAction: () => false, isGachaAction: () => false, farmOperations: { assertCurrent() {} },
    stateSseBroker: { expectWake() {}, clearWake() {} },
    commandResultPush: { has: () => false, register() {}, unregister() {}, readAdmission },
    ownershipCommandReadback: async (_account, _cid, command) => command,
    sql: async statement => { calls.push(statement); await insert(); if (failInsert) throw Error('INSERT_FAILED'); return affected; },
    databaseQueueFull: () => queueFull, notifyPersistentAgentCommand: notify,
  });
  const commandId = randomUUID();
  return { calls, commandId, submit: () => withRegisteredCommand('allocate_stat_point', () => queue(account, 7,
    { action: 'allocate_stat_point', commandId }, { stat: 'str' })) };
}
