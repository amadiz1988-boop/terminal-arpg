// G8L-211 move direct W1 (g211-move-direct-plan PLAN A′ §3, §5.2): explore_move goes to Native as one hub MOVE line plus a UDP PA_HUB_V1
// read hint, 0 SQL, only when the Web switch is on AND the hub of the current connection declared MOVE (CAPS MOVE); anything else keeps the
// incumbent DB path (one INSERT) and the fallback is logged. Expected values: the line grammar and the CAPS answer are Native N1's contract
// (PaNotifyNativeContract.md "MOVE direct"; hub token grammar notify_tcp.hpp valid_token), the 0-SQL rule is PLAN §1.2/§3.3 and the order
// rule (Native first) is the 12/05 control ruling. The real queueOwnershipCommand runs from the source (command-hint-harness way).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { commandWriteGrant, enqueueCommand, withRegisteredCommand, createSessionCapabilityCache } from './fixtures/command-gate-runtime.mjs';
import { allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { activeRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { buildCommandView } from '../ops/ro-stack/command-result-push.mjs';
import { commandOutcome, isTerminalOutcome } from '../ops/ro-stack/dashboard/command-outcome.mjs';
import { SERVER_AGENT_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { TcpHubTransport, PaNotifyRelay, createPaNotifyRelayFromEnv } from '../ops/ro-stack/pa-notify-relay.mjs';
import { createMoveDirect } from '../ops/ro-stack/persistent-agent/move-direct.mjs';

const HUB_PORT = 39112, TOKEN = 'tok-7';

// A relay on a fake socket. hub(line) is a line from Native; writes are the node's lines, datagrams the UDP hints.
function hub() {
  const writes = [], datagrams = [], sockets = [];
  let udpClosed = 0;
  const open = () => {
    const socket = Object.assign(new EventEmitter(), { full: false, write(line) { writes.push(line.replace(/\n$/, '')); return !this.full; }, destroy() { this.emit('close'); } });
    sockets.push(socket);
    return socket;
  };
  const transport = new TcpHubTransport({ port: HUB_PORT, connect: open, clock: () => 1000, setTicker: () => 1, clearTicker() {},
    setTimer: () => 1, clearTimer() {}, random: () => 0, askCaps: true,
    createUdp: () => ({ on() {}, unref() {}, close() { udpClosed += 1; }, send: (...args) => datagrams.push(args.slice(0, 3)) }) });
  const relay = new PaNotifyRelay({ transport, clock: () => 1000, setTimer: () => 1, clearTimer() {} });
  transport.start();
  relay.subscribe(7, TOKEN);
  const socket = () => sockets.at(-1);
  socket().emit('connect');
  return { transport, relay, writes, datagrams, socket, say: line => socket().emit('data', line + '\n'), udpClosed: () => udpClosed };
}

async function queue({ enabled, relay, logs = [] }) {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const start = source.indexOf('function buildAgentCommandInsertSql(');
  const end = source.indexOf('\nawait sql(`CREATE TABLE IF NOT EXISTS web_sessions (', start);
  assert.ok(start >= 0 && end > start);
  const account = { accountId: 1, characterId: 7 }, calls = [];
  const sessionCapabilities = createSessionCapabilityCache({ load: () => ({ controlOwner: SERVER_AGENT_OWNER,
    ownershipState: SERVER_AGENT_OWNER, resident: true, rolloutAllowed: true }) });
  await sessionCapabilities.connect(account);
  class HttpError extends Error { constructor(statusCode, message, retryAfter, publicCode, admission) { super(message); Object.assign(this, { statusCode, publicCode, admission }); } }
  const moveDirect = createMoveDirect({ enabled, relay: () => relay, log: line => logs.push(line) });
  const run = runInNewContext(source.slice(start, end) + '\nqueueOwnershipCommand', {
    HttpError, createHash, randomUUID, activeRequestIntent, buildCommandView, commandWriteGrant, enqueueCommand,
    allocationPayload, SERVER_AGENT_OWNER, sessionCapabilities, escapeSql: String,
    ownershipActions: new Set(['explore_move', 'explore_enter']), rolloutGatedActions: new Set(),
    commandIdPattern: /^[0-9a-f-]{36}$/, AUCTION_ACTIONS: {}, CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(), VOICE_ACTION: 'send_voice',
    isKafraAction: () => false, isGachaAction: () => false, farmOperations: { assertCurrent() {} },
    stateSseBroker: { expectWake() {}, clearWake() {} },
    commandResultPush: { has: () => false, register() { calls.push('register'); }, unregister() {}, readAdmission: async () => ({ status: 'QUEUED' }) },
    ownershipCommandReadback: async (_account, _cid, command) => command,
    sql: async statement => { calls.push(statement); return '1\t301'; },
    databaseQueueFull: () => false, notifyPersistentAgentCommand: () => calls.push('wake'), moveDirect,
  });
  const submit = body => withRegisteredCommand(body.action, () => run(account, 7, { commandId: randomUUID(), viewerToken: TOKEN, expectedRevision: 0, ...body }));
  return { submit, calls, moveDirect, logs };
}
const inserts = calls => calls.filter(call => typeof call === 'string' && call.includes('INSERT IGNORE INTO persistent_agent_command')).length;
const moves = writes => writes.filter(line => line.startsWith('MOVE '));

test('the hub is asked CAPS on every connection; only CAPS MOVE declares, a bare CAPS or a lost connection withdraws it', () => {
  const h = hub();
  assert.ok(h.writes.includes('CAPS'), 'CAPS is sent on connect');
  assert.equal(h.relay.moveDirect, false, 'an older Native never answers: not declared');
  assert.equal(h.relay.sendMove(7, TOKEN, 1, 3), false, 'the transport itself refuses MOVE before a declaration');
  assert.deepEqual(moves(h.writes), []);
  h.say('CAPS MOVE');
  assert.equal(h.relay.moveDirect, true);
  h.say('CAPS');
  assert.equal(h.relay.moveDirect, false, 'Native switch off answers a bare CAPS');
  h.say('CAPS MOVE');
  h.socket().emit('close');
  assert.equal(h.relay.moveDirect, false, 'a lost connection forgets the declaration');
  assert.equal(h.relay.sendMove(7, TOKEN, 1, 3), false, 'nothing written while disconnected');
  for (const line of ['CAPSMOVE', 'CAPSX MOVE', 'CAPS MOVEX', 'caps MOVE', 'PONG MOVE']) {
    const g = hub(); g.say(line);
    assert.equal(g.relay.moveDirect, false, `${line} is not a declaration`);
  }
  const g = hub(); g.say('CAPS FOO MOVE');
  assert.equal(g.relay.moveDirect, true, 'MOVE among other capabilities declares');
});

test('route table: switch, declaration and body decide; direct = one MOVE line + one PA_HUB_V1 to the hub port, 0 SQL, no result wait', async () => {
  const N = 4294967295;
  const rows = [
    // [name, enabled, declared, body, want: 'direct' | 'db' | 503, line]
    ['switch off, Native declared', false, true, { action: 'explore_move', dir: 3, n: 1 }, 'db'],
    ['switch on, Native not declared', true, false, { action: 'explore_move', dir: 3, n: 1 }, 'db'],
    ['declared, walk', true, true, { action: 'explore_move', dir: 3, n: 1 }, 'direct', `MOVE 7 ${TOKEN} 1 3`],
    ['declared, release', true, true, { action: 'explore_move', n: 2 }, 'direct', `MOVE 7 ${TOKEN} 2 -`],
    ['declared, dir 0', true, true, { action: 'explore_move', dir: 0, n: 3 }, 'direct', `MOVE 7 ${TOKEN} 3 0`],
    ['declared, n at the top', true, true, { action: 'explore_move', dir: 7, n: N }, 'direct', `MOVE 7 ${TOKEN} ${N} 7`],
    ['declared, enter stays DB (even with an n)', true, true, { action: 'explore_enter', warpId: 5, n: 9 }, 'db'],
    ...[undefined, null, 0, -1, 1.5, '3', N + 1, false, '', 'toString', '__proto__', 'constructor', NaN].map(n =>
      [`declared, n=${String(n)}`, true, true, { action: 'explore_move', dir: 3, ...(n === undefined ? {} : { n }) }, 'db']),
    ['declared, token with a space', true, true, { action: 'explore_move', dir: 3, n: 1, viewerToken: 'a b' }, 'db'],
    ['declared, token over 64', true, true, { action: 'explore_move', dir: 3, n: 1, viewerToken: 'a'.repeat(65) }, 'db'],
  ];
  for (const [name, enabled, declared, body, want, line] of rows) {
    const h = hub();
    if (declared) h.say('CAPS MOVE');
    const q = await queue({ enabled, relay: h.relay });
    h.writes.length = 0;
    const view = await q.submit(body);
    if (want === 'direct') {
      assert.equal(q.calls.length, 0, `${name}: 0 SQL, no register, no wake`);
      assert.deepEqual(moves(h.writes), [line], name);
      assert.deepEqual(h.datagrams, [['PA_HUB_V1', HUB_PORT, '127.0.0.1']], `${name}: the read hint goes to the hub's own port`);
      assert.equal(view.status, 'ACCEPTED', `${name}: taken, no terminal (12/15 ruling V2: clif_parse_WalkToXY has no ACK)`);
      assert.equal(view.action, 'explore_move');
    } else {
      assert.equal(inserts(q.calls), 1, `${name}: the DB path (one INSERT)`);
      assert.deepEqual(moves(h.writes), [], `${name}: no MOVE line`);
      assert.deepEqual(h.datagrams, [], `${name}: no hint`);
      assert.equal(view.status, 'QUEUED', name);
    }
  }
});

test('V2: an accepted direct move carries no terminal - Web never declares CONFIRMED, the result is the explore field and the position push', async () => {
  const h = hub();
  h.say('CAPS MOVE');
  const q = await queue({ enabled: true, relay: h.relay });
  const view = await q.submit({ action: 'explore_move', dir: 3, n: 1 });
  assert.equal(view.status, 'ACCEPTED');
  assert.equal(view.reasonCode, null);
  assert.equal(view.resultingRevision, null);
  assert.equal(view.confirmedAt, null, 'no completion time: nothing was confirmed');
  assert.equal(isTerminalOutcome(commandOutcome(view)), false, 'the page-side classifier sees a command still open, not a settled one');
  assert.equal(q.calls.length, 0, 'still 0 SQL, nothing registered for a result push');
});

test('declared but the node is blocked: 503 MOVE_HUB_BUSY refused, nothing written, nothing queued, 0 SQL', async () => {
  const h = hub();
  h.say('CAPS MOVE');
  h.socket().full = true;
  h.relay.requestSnapshot(7); // a write that returns false marks the node blocked
  const pending = h.transport.pending.size;
  const q = await queue({ enabled: true, relay: h.relay });
  h.writes.length = 0;
  await assert.rejects(q.submit({ action: 'explore_move', dir: 3, n: 1 }),
    error => error.statusCode === 503 && error.publicCode === 'MOVE_HUB_BUSY' && error.admission === 'refused');
  assert.equal(q.calls.length, 0);
  assert.deepEqual(h.writes, []);
  assert.equal(h.transport.pending.size, pending, 'a MOVE never enters the blocked queue (it could replace a SUB of the cid)');
  assert.deepEqual(h.datagrams, []);
  assert.equal(q.moveDirect.stats().busy, 1);
});

test('the fallback is logged once per change and counted; the switch off never reads the relay', async () => {
  const h = hub();
  const logs = [];
  const q = await queue({ enabled: true, relay: h.relay, logs });
  await q.submit({ action: 'explore_move', dir: 3, n: 1 });
  await q.submit({ action: 'explore_move', dir: 4, n: 2 });
  assert.equal(logs.length, 1);
  assert.match(logs[0], /fallback to DB/);
  h.say('CAPS MOVE');
  await q.submit({ action: 'explore_move', dir: 4, n: 3 });
  h.say('CAPS');
  await q.submit({ action: 'explore_move', n: 4 });
  assert.equal(logs.length, 3);
  assert.match(logs[1], /declared MOVE/);
  assert.match(logs[2], /fallback to DB/);
  assert.deepEqual(q.moveDirect.stats(), { enabled: true, declared: false, sent: 1, busy: 0, undeclared: 3, unfit: 0 });
  let read = 0;
  const off = createMoveDirect({ enabled: false, relay: () => { read += 1; return h.relay; }, log: () => assert.fail('no log when off') });
  assert.equal(off.route(7, { dir: 1, n: 1, viewerToken: TOKEN }), 'db');
  assert.equal(read, 0);
});

test('the switch is PERSISTENT_AGENT_MOVE_DIRECT exactly "1"; stop() closes the hint socket', () => {
  const declared = { moveDirect: true, sendMove: () => true };
  for (const [value, on] of [['1', true], ['0', false], ['', false], ['true', false], [' 1', false], [undefined, false]]) {
    const saved = process.env.PERSISTENT_AGENT_MOVE_DIRECT;
    if (value === undefined) delete process.env.PERSISTENT_AGENT_MOVE_DIRECT; else process.env.PERSISTENT_AGENT_MOVE_DIRECT = value;
    try { assert.equal(createMoveDirect({ relay: () => declared, log() {} }).route(7, { n: 1, viewerToken: TOKEN }) === 'sent', on, String(value)); }
    finally { if (saved === undefined) delete process.env.PERSISTENT_AGENT_MOVE_DIRECT; else process.env.PERSISTENT_AGENT_MOVE_DIRECT = saved; }
  }
  const h = hub();
  h.say('CAPS MOVE');
  assert.equal(h.relay.sendMove(7, TOKEN, 1, 2), true);
  h.transport.stop();
  assert.equal(h.udpClosed(), 1);
});

// G8L-211 PK-N5 1b (D31, R3): CAPS is now asked on every connection (the SVC capability, Native PR #388); the switch decides MOVE only.
test('switch off, MOVE is never declared even when the hub answers CAPS MOVE; PERSISTENT_AGENT_MOVE_DIRECT exactly "1" lets it count', () => {
  for (const [value, asks] of [[undefined, false], ['0', false], ['', false], ['true', false], ['1', true]]) {
    const writes = [];
    const socket = Object.assign(new EventEmitter(), { write: line => { writes.push(line); return true; }, destroy() {} });
    const env = { PERSISTENT_AGENT_EVENT_PORT: String(HUB_PORT), ...(value === undefined ? {} : { PERSISTENT_AGENT_MOVE_DIRECT: value }) };
    const relay = createPaNotifyRelayFromEnv(env, { connect: () => socket, setTicker: () => 1, clearTicker() {}, setTimer: () => 1, clearTimer() {} });
    relay.subscribe(7, TOKEN);
    socket.emit('connect');
    assert.equal(writes.includes('CAPS\n'), true, `switch ${String(value)}: CAPS asked`);
    socket.emit('data', 'CAPS MOVE SVC\n');
    assert.equal(relay.moveDirect, asks, `switch ${String(value)}`);
    relay.transport.stop();
  }
});
