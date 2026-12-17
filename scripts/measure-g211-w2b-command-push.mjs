#!/usr/bin/env node
// G8L-211 W2-B synthetic measurement (指令結果推送合約 v0.4 §12.1 W2-B 驗收量測). No Native, no DB, no browser, no production:
// G8L-211 PK-W4: the Web no longer reads the command table on a PA_RESULT wake; the result is Native's command frame. Here Native's
// frame (built with the real view/frame builders of command-result-push.mjs from a fake in-memory command row) goes through the real
// SSE encoder (combat-sse.mjs), is parsed back like EventSource does, and reaches the REAL browser bus + delta client (state-delta.js
// in a vm) and the REAL consumer modules; the real push module keeps the in-flight list. Native live fields (full/delta) go through
// the real delta client. Timed from "Native pushed the command frame" (or "Native pushed the arrival full") to the consumer's
// visible outcome. Browser rendering, network and real Native timing are NOT included.
//   node scripts/measure-g211-w2b-command-push.mjs [--rounds 30] [--json]
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { performance } from 'node:perf_hooks';
import { buildCommandFrame, buildCommandView, createCommandResultPush } from '../ops/ro-stack/command-result-push.mjs';
import { encodeSseEvent } from '../ops/ro-stack/combat-sse.mjs';

const args = process.argv.slice(2);
const ROUNDS = Number(args[args.indexOf('--rounds') + 1]) > 0 ? Number(args[args.indexOf('--rounds') + 1]) : 30;
const CID = 7, AID = 8;
const vmContext = { setTimeout, clearTimeout, AbortController };
vmContext.globalThis = vmContext;
for (const file of ['state-delta.js', 'state-delta-view.js', 'command-tracking.js', 'state-delta-commands.js']) // index.html order
  runInNewContext(readFileSync(new URL('../ops/ro-stack/dashboard/' + file, import.meta.url), 'utf8'), vmContext);
const SD = vmContext.StateDelta;
globalThis.StateDelta = SD; // consumer modules read globalThis.StateDelta.commands
const { createHubReturn } = await import('../ops/ro-stack/dashboard/world-tree-return.mjs');
const { ServiceEntrySession } = await import('../ops/ro-stack/dashboard/service-entry-session.mjs');
const { KafraController } = await import('../ops/ro-stack/dashboard/kafra-ui.mjs');
const { kafraCommandPayload } = await import('../ops/ro-stack/dashboard/kafra-contract.mjs');
const { snapshot: kafraSnapshot, syntheticTransfer } = await import('./kafra-test-data.mjs');
const uuid = () => crypto.randomUUID();
const hex = (value) => (value ? Buffer.from(JSON.stringify(value)).toString('hex').toUpperCase() : '');

// ---- fake persistent_agent_command table + the real W2-A push ----
function world() {
  const rows = new Map(), counts = { sql: 0, commandGet: 0, kafra: 0, serviceRead: 0 };
  const sql = async (query) => {
    counts.sql += 1;
    const ids = [...query.matchAll(/'([0-9a-f-]{36})'/g)].map((m) => m[1]);
    return ids.map((id) => rows.get(id)).filter(Boolean).map((r) => [r.commandId, r.charId, r.action, r.expectedRevision, r.status,
      r.reasonCode ?? '', r.resultingRevision ?? '', r.confirmedAt ?? '', hex(r.receipt)].join('\t')).join('\n');
  };
  // One viewer of CID; publish() → SSE bytes → parsed event → the page's listener (app.js / service-push.mjs behaviour).
  const viewer = { delta: true, closed: false, accountId: AID };
  const broker = { settings: { commandSource: 'web' }, byCharacter: new Map([[CID, new Set([viewer])]]),
    publish(frame) {
      const text = encodeSseEvent({ event: frame.type, data: { ...frame, characterId: frame.cid } });
      const data = JSON.parse(text.split('\n').find((line) => line.startsWith('data: ')).slice(6));
      SD.commands.deliver(data);
    } };
  const push = createCommandResultPush({ sql, broker, log: () => {} });
  const client = SD.createDeltaClient({ apply() {}, fullState() {}, reconnect() {}, getState: () => null });
  let seq = 0;
  const live = (type, f) => client.handle(type, { v: 1, t: type, cid: CID, epoch: 'e1', seq: ++seq, f });
  // Native: write the row, then push its command frame (relay → broker.publish); no Web read.
  const native = async (commandId, patch) => {
    const r = { ...rows.get(commandId), ...patch, reasonCode: patch.reasonCode ?? null };
    rows.set(commandId, r);
    const view = buildCommandView({ ...r, resultingRevision: r.resultingRevision ?? null, confirmedAt: r.confirmedAt ?? null },
      r.receipt ? JSON.stringify(r.receipt) : '');
    broker.publish({ ...buildCommandFrame(view, { epoch: 'e1', ts: Date.now(), mt: r.confirmedAt ?? Date.now() }).frame });
  };
  const queue = (commandId, action, expectedRevision = 50) => {
    push.register(CID, commandId, action);
    rows.set(commandId, { commandId, charId: CID, action, expectedRevision, status: 'QUEUED', reasonCode: null });
    return { commandId, charId: CID, action, status: 'QUEUED', reasonCode: null, expectedRevision, resultingRevision: null, confirmedAt: null, receipt: null };
  };
  return { rows, counts, push, live, native, queue };
}
const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b), at = (p) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
  return { n: sorted.length, p50: +at(0.5).toFixed(2), p95: +at(0.95).toFixed(2), max: +sorted.at(-1).toFixed(2) };
};
const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const tick = () => new Promise((resolve) => setImmediate(resolve));

async function hubReturnArrival() {
  SD.commands = SD.createCommandBus();
  const w = world(), requestId = uuid();
  w.live('full', { map: 'prt_fild08', mode: 'PERSISTENT_IDLE', rev: 40 });
  let hiddenAt = null;
  const hub = createHubReturn({ newId: () => requestId, storage: memory(), timeoutMs: 75_000,
    overlay: { show() {}, hide() { hiddenAt = performance.now(); } },
    request: async (path) => (path.endsWith('/controller') ? { liveStatus: { fresh: true, map: 'prt_fild08' } }
      : { reason: 'WORLD_MAP_TELEPORT_QUEUED', command: w.queue(requestId, 'world_map_teleport', 40) }) });
  const run = hub.run(CID);
  await tick(); await tick();
  const t0 = performance.now();
  w.live('full', { map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 41 }); // Native: map change → full (no command frame needed)
  const result = await run;
  return { ms: hiddenAt - t0, ok: result.status === 'ARRIVED', sql: w.counts.sql };
}

async function serviceEntry(status) {
  SD.commands = SD.createCommandBus();
  const w = world(), commandId = uuid(), states = [];
  w.live('full', { map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 50, owner: 'SERVER_AGENT', own: 'SERVER_AGENT', resident: true });
  const receipt = { operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId, serviceKind: 'KAFRA', npcName: '#G8L_HubStorage',
    targetMap: 'g8l_hub', originMap: 'g8l_hub', entryMode: 'SAME_MAP', x: 20, y: 18, travelMode: 'HUB_DIRECT', ready: true, resultingRevision: 51 };
  let settledAt = null;
  const session = new ServiceEntrySession({ storage: memory(), newId: () => commandId,
    update: (state, detail) => { states.push(state); if (['READY', 'ERROR'].includes(state)) settledAt = performance.now(); },
    request: async (path, options) => {
      if (path.endsWith('/ownership')) return { ownership: { charId: CID, owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true, revision: 50, agentMode: 'PERSISTENT_IDLE' } };
      if (options?.method === 'POST') return { command: w.queue(commandId, 'service_enter') };
      if (path.includes('/ownership/commands/')) { w.counts.commandGet += 1; throw new Error('no GET expected'); }
      if (path === '/api/kafra') { w.counts.serviceRead += 1; return { charId: CID, revision: 51, consistent: true, available: true, map: 'g8l_hub', service: { npc: '#G8L_HubStorage', map: 'g8l_hub' } }; }
      throw new Error(path);
    } });
  const entering = session.enter('KAFRA', CID, async () => 'ended');
  await tick(); await tick();
  const t0 = performance.now();
  if (status === 'CONFIRMED') {
    w.live('delta', { mode: 'SERVICE_INTERACTION', rev: 51 });
    await w.native(commandId, { status: 'CONFIRMED', resultingRevision: 51, confirmedAt: Date.now(), receipt });
  } else await w.native(commandId, { status: 'REJECTED', reasonCode: 'SERVICE_ENTRY_ACTIVITY_BUSY', confirmedAt: Date.now() });
  await entering;
  return { ms: settledAt - t0, ok: status === 'CONFIRMED' ? session.state === 'READY' : states.at(-1) === 'ERROR',
    commandGet: w.counts.commandGet, serviceRead: w.counts.serviceRead, sql: w.counts.sql };
}

async function playerHunt() {
  SD.commands = SD.createCommandBus();
  const w = world(), commandId = uuid(), notice = { textContent: '' };
  let confirmedAt = null;
  const text = { set textContent(value) { notice.textContent = value; if (value === '遊戲伺服器已確認掛機指令') confirmedAt = performance.now(); },
    get textContent() { return notice.textContent; } };
  const settled = SD.settleAutomationCommand(w.queue(commandId, 'start_farm'), { isCurrent: () => true, applyController() {}, sync() {}, query: () => text });
  await tick();
  const t0 = performance.now();
  await w.native(commandId, { status: 'CONFIRMED', resultingRevision: 51, confirmedAt: Date.now() });
  await settled;
  return { ms: confirmedAt - t0, ok: confirmedAt !== null, sql: w.counts.sql };
}

// Field gacha entry (gacha-shell.mjs sequence): /api/gacha off hub → 回世界樹 → arrival push → /api/gacha on hub → page.
// Timed from the arrival full to the page change; the Native travel time itself is outside this measurement.
async function fieldGacha() {
  SD.commands = SD.createCommandBus();
  const w = world(), requestId = uuid();
  let onHub = false, assignedAt = null;
  w.live('full', { map: 'prt_fild08', mode: 'PERSISTENT_IDLE', rev: 40 });
  const hub = createHubReturn({ newId: () => requestId, storage: memory(),
    request: async (path) => (path.endsWith('/controller') ? { liveStatus: { fresh: true, map: 'prt_fild08' } }
      : { reason: 'WORLD_MAP_TELEPORT_QUEUED', command: w.queue(requestId, 'world_map_teleport', 40) }) });
  const readEntry = async () => ({ onHub });
  const click = (async () => {
    if ((await readEntry()).onHub) return;
    const travel = await hub.run(CID);
    if (travel.status === 'ARRIVED' && (await readEntry()).onHub) assignedAt = performance.now();
  })();
  await tick(); await tick(); await tick();
  const t0 = performance.now();
  onHub = true;
  w.live('full', { map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 41 });
  await click;
  return { ms: assignedAt - t0, ok: assignedAt !== null };
}

async function kafra() {
  SD.commands = SD.createCommandBus();
  const w = world(), before = kafraSnapshot();
  const commandId = uuid(), intent = kafraCommandPayload(before, before.inventory[1], 'DEPOSIT', 2, commandId);
  const { after, receipt } = syntheticTransfer(before, intent);
  let current = before;
  const c = new KafraController({ results: SD.commands, storage: memory(), newId: () => commandId, update: () => {},
    request: async (path, options) => {
      if (path === '/api/kafra') { w.counts.kafra += 1; return structuredClone(current); }
      if (options?.method === 'POST') return { command: w.queue(commandId, intent.action, intent.expectedRevision) };
      if (path.includes('/ownership/commands/')) { w.counts.commandGet += 1; return { command: w.rows.get(commandId) }; }
      throw new Error(path);
    } });
  c.snapshot = before;
  const submitted = c.submit(before.inventory[1], 'DEPOSIT', 2);
  await tick(); await tick();
  const t0 = performance.now();
  const progress = (reason) => ({ commandId, operation: 'DEPOSIT', accountId: intent.accountId, charId: CID, storId: 0, outcome: 'UNCERTAIN', reason });
  await w.native(commandId, { status: 'ACCEPTED', reasonCode: 'STORAGE_EXECUTING', receipt: progress('STORAGE_EXECUTING') });
  await w.native(commandId, { status: 'ACCEPTED', reasonCode: 'STORAGE_SAVE_PENDING', receipt: progress('STORAGE_SAVE_PENDING') });
  current = after;
  await w.native(commandId, { status: 'CONFIRMED', resultingRevision: receipt.resultingRevision, confirmedAt: Date.now(), receipt });
  await submitted;
  return { ms: performance.now() - t0, ok: c.state === 'CONFIRMED', commandGet: w.counts.commandGet, kafra: w.counts.kafra };
}

const scenarios = {
  hubReturnOverlay: hubReturnArrival, serviceEntryConfirmed: () => serviceEntry('CONFIRMED'),
  serviceEntryRejected: () => serviceEntry('REJECTED'), playerHuntConfirmed: playerHunt, fieldGachaAfterArrival: fieldGacha, kafraDeposit: kafra,
};
const report = {};
for (const [name, run] of Object.entries(scenarios)) {
  const samples = [];
  for (let i = 0; i < ROUNDS; i += 1) samples.push(await run());
  const failed = samples.filter((s) => !s.ok).length;
  const extra = Object.fromEntries(['commandGet', 'kafra', 'serviceRead', 'sql'].filter((k) => k in samples[0])
    .map((k) => [k, { min: Math.min(...samples.map((s) => s[k])), max: Math.max(...samples.map((s) => s[k])) }]));
  report[name] = { ms: stats(samples.map((s) => s.ms)), failed, ...extra };
}
if (args.includes('--json')) console.log(JSON.stringify({ rounds: ROUNDS, node: process.version, report }, null, 2));
else for (const [name, r] of Object.entries(report)) console.log(name, JSON.stringify(r));
