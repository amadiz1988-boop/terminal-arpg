import test from 'node:test';
import assert from 'node:assert/strict';
const busContext={setTimeout,clearTimeout};busContext.globalThis=busContext;
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: busContext});
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { allocationPayload } from '../ops/ro-stack/command-admission.mjs';
import { SERVER_AGENT_OWNER } from '../ops/ro-stack/persistent-agent/web-canary.mjs';
import { kafraSnapshot, kafraCommandPayload, validateKafraSelection, parseKafraReceipt,
  kafraReadbackReady, normalizeKafraPayload } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import { KafraController, itemLabel, reasons } from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import * as kafraUI from '../ops/ro-stack/dashboard/kafra-ui.mjs';
import { snapshot, commandId, syntheticTransfer } from './kafra-test-data.mjs';
import { isKafraAction } from '../ops/ro-stack/dashboard/kafra-contract.mjs';
import { createCommandGate, commandWriteGrant } from '../ops/ro-stack/command-gate.mjs';
import { enqueueCommand } from '../ops/ro-stack/command-queue-writer.mjs';
import { activeRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { buildCommandView, createCommandResultPush, commandViewSql } from '../ops/ro-stack/command-result-push.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
const store = () => { const m = new Map(); return { getItem: k => m.get(k), setItem: (k,v) => m.set(k,v), removeItem: k => m.delete(k) }; };
function intent(s, op = 'DEPOSIT') { return kafraCommandPayload(s, (op === 'DEPOSIT' ? s.inventory : s.storage)[1], op, 2, commandId); }
test('Kafra surface preserves terminal transaction details over snapshot availability reasons', () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard/kafra-surface.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('  const states='), end = source.indexOf('  refresh.addEventListener', start);
  assert.ok(start >= 0 && end > start);
  const scene = { dataset: {} }, notice = { textContent: '' };
  let paints = 0;
  // Execute the real surface render callback with the existing VM fixture seam.
  // No Browser, Native or transport is substituted as gameplay evidence.
  runInNewContext(source.slice(start, end), { scene, notice, active: true, side: 'DEPOSIT', parts: {DEPOSIT: {queue: {running: false, reason: '', step() {}}}}, film: null, reasons, controller: {pending: null, busy: false, staleSnapshot: null}, kafraReasonMessage: kafraUI.kafraReasonMessage,
    paint: () => { paints++; } });
  for (const reason of ['KAFRA_READBACK_STALE', 'KAFRA_SERVICE_UNAVAILABLE']) {
    for (const [state, detail, expected] of [
      ['REJECTED', 'STORAGE_SCRIPT_NOT_READY', '交易遭拒絕：倉庫服務對話尚未就緒，暫時無法進行倉庫操作'],
      // G8L-211 standby-text: STORAGE_RESULT_UNKNOWN is a pushed standbyReason, so it has a base sentence (the serviceEntry chain reads base).
      ['UNCERTAIN', 'STORAGE_RESULT_UNKNOWN', '結果待確認，請檢查同一筆交易：倉庫操作的結果尚未確認，請先核對倉庫與背包'],
      ['REJECTED', null, '交易遭拒絕'],
      ['UNCERTAIN', null, '結果待確認，請檢查同一筆交易'],
    ]) {
      scene.render(state, { reason, consistent: true }, detail);
      assert.equal(scene.dataset.state, state);
      assert.equal(notice.textContent, expected);
    }
    for (const state of ['IDLE', 'READY']) {
      scene.render(state, { reason, consistent: true }, null);
      assert.equal(notice.textContent, reasons[reason]);
    }
  }
  assert.equal(paints, 12);
});
test('deposit and withdrawal preserve exact slot, full attributes and both generations', () => {
  const s = snapshot();
  for (const op of ['DEPOSIT','WITHDRAW']) {
    const p = intent(s, op); assert.equal(p.quantity, 2); assert.equal(p.itemIdentity.refine, 1);
    assert.equal(p[op === 'DEPOSIT' ? 'inventoryIndex' : 'storageIndex'], op === 'DEPOSIT' ? 4 : 3);
    assert.equal(p.inventoryGeneration, 10); assert.equal(p.storageGeneration, 30);
    validateKafraSelection(s, p);
    const { after, receipt } = syntheticTransfer(s, p);
    assert.ok(parseKafraReceipt(receipt)); assert.ok(kafraReadbackReady(after, receipt, p));
    assert.equal(s.inventory[1].amount, 5);
  }
});
test('stale generation, moved slot, wrong attributes and foreign owner fail closed', () => {
  const s = snapshot(), p = intent(s);
  for (const patch of [{ inventoryGeneration: 9 }, { storageGeneration: 29 }, { expectedRevision: 19 },
    { inventoryIndex: 0 }, { itemIdentity: { ...p.itemIdentity, refine: 7 } }])
    assert.throws(() => validateKafraSelection(s, { ...p, ...patch }));
  assert.throws(() => normalizeKafraPayload({ ...p, accountId: 9 }, 8, 7));
  for (const identityPatch of [{ cards: [4001,0,0,0] }, { uniqueId: '12345' },
    { options: [{ id: 1, value: 4, param: 0 }, ...p.itemIdentity.options.slice(1)] }])
    assert.throws(() => validateKafraSelection(s, { ...p, itemIdentity: { ...p.itemIdentity, ...identityPatch } }));
});
test('receipt and both readbacks are required, including exact equal-generation rows', () => {
  const s = snapshot(), p = intent(s), { after, receipt } = syntheticTransfer(s, p);
  for (const patch of [{ sourceAmountAfter: 999 }, { storageAfter: null }, { itemIdentity: {} },
    { sourceAmountBefore: 999, sourceAmountAfter: 997 }, { zenyAfter: null }])
    assert.equal(parseKafraReceipt({ ...receipt, ...patch }), null);
  for (const patch of [{ storageGeneration: 30 }, { inventoryGeneration: 10 }, { revision: 20 },
    { storage: s.storage }, { inventory: s.inventory }, { accountId: 9 }, { consistent: false }])
    assert.equal(kafraReadbackReady({ ...after, ...patch }, receipt, p), false);
  assert.equal(kafraReadbackReady(after, receipt, { ...p, quantity: 1 }), false);
});
test('authoritative projection requires owner, freshness and matched revisions', () => {
  const s = snapshot(), now = Date.now();
  const input = { accountId: 8, charId: 7, now, service: s.service,
    state: { accountId: 8, charId: 7, revision: 20, agentEnabled: true, controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE' },
    live: { accountId: 8, fresh: true, revision: 20, map: 'prontera' },
    model: { character: { revision: 20, inventoryGeneration: 10 }, inventory: s.inventory },
    storageRow: { revision: 20, generation: 30, updatedAt: now, available: true, activeCommandId: '',
      snapshot: { schemaVersion: 1, accountId: 8, storId: 0, capacity: 600, usedSlots: 2, entries: s.storage } } };
  assert.equal(kafraSnapshot(input).available, true);
  assert.equal(kafraSnapshot({ ...input, storageRow: { ...input.storageRow, activeCommandId: commandId } }).available, false);
  for (const patch of [{ revision: 19 }, { updatedAt: now - 20000 }, { generation: 0 }])
    assert.equal(kafraSnapshot({ ...input, storageRow: { ...input.storageRow, ...patch } }).consistent, false);
});
test('double click only posts once, HTTP acceptance waits for dual readback', async () => {
  const s = snapshot(), p = intent(s), { after, receipt } = syntheticTransfer(s, p), events = [];
  let posts = 0, release;
  const gate = new Promise(r => { release = r; });
  const c = new KafraController({ storage: store(), newId: () => commandId, wait: async () => {},
    update: state => events.push(state), request: async (path, options) => {
      if (options?.method === 'POST') { posts++; await gate; return {}; }
      if (path === '/api/kafra') return after;
      return { command: { commandId, action: p.action, status: 'CONFIRMED', resultingRevision: receipt.resultingRevision, receipt } };
    } }); c.snapshot = s;
  const first = c.submit(s.inventory[1], 'DEPOSIT', 2);
  assert.equal(await c.submit(s.inventory[1], 'DEPOSIT', 2), false); assert.equal(posts, 1);
  assert.equal(c.state, 'SUBMITTING'); release(); await first;
  assert.equal(c.state, 'CONFIRMED'); assert.ok(events.includes('WAITING_CONFIRMATION'));
});
test('pending commands skip redundant projections with equal virtual request costs and rapid clicks', async t => {
  // Baseline captured before the fix: POST, QUEUED, readback, ACCEPTED,
  // readback, CONFIRMED, readback. Every request costs the same 200 virtual ms.
  const requestCostMs = 200, baselineRequests = 7, baselineWaitMs = 2000;
  for (const operation of ['DEPOSIT', 'WITHDRAW']) for (const rapidClicks of [1, 5, 10]) {
    await t.test(`${operation} rapid ${rapidClicks}`, async () => {
      const s = snapshot(), p = intent(s, operation), { after, receipt } = syntheticTransfer(s, p);
      const requests = [], waits = [], events = [];
      let virtualMs = 0, posts = 0, commandReads = 0, projectionReads = 0;
      const results=busContext.StateDelta.createCommandBus();
      const c = new KafraController({results, storage: store(), newId: () => commandId,
        wait: async ms => { waits.push(ms); virtualMs += ms; },
        update: state => events.push({ state, atMs: virtualMs }),
        request: async (path, options) => {
          virtualMs += requestCostMs;
          if (options?.method === 'POST') {
            posts++; requests.push('POST');
            setImmediate(()=>{
              requests.push('ACCEPTED');results.deliver({command:{commandId,charId:s.charId,action:p.action,status:'ACCEPTED'}});
              setImmediate(()=>{requests.push('CONFIRMED');results.deliver({command:{commandId,charId:s.charId,action:p.action,status:'CONFIRMED',resultingRevision:receipt.resultingRevision,receipt}});});
            });
            return {command:{commandId,charId:s.charId,action:p.action,status:'QUEUED'}};
          }
          if (path === '/api/kafra') {
            projectionReads++; requests.push('READBACK');
            assert.equal(commandReads, 0, 'projection follows pushed confirmation without a command GET');
            return after;
          }
          commandReads++;
          assert.fail(`unexpected command read: ${path}`);
        } });
      c.snapshot = s;
      const row = (operation === 'DEPOSIT' ? s.inventory : s.storage)[1];
      const calls = await Promise.all(Array.from({ length: rapidClicks }, () => c.submit(row, operation, 2)));
      assert.equal(calls.filter(Boolean).length, 1);
      assert.equal(posts, 1); assert.equal(commandReads, 0); assert.equal(projectionReads, 1);
      assert.deepEqual(requests, ['POST', 'ACCEPTED', 'CONFIRMED', 'READBACK']);
      assert.deepEqual(waits, []); // v0.4.1/connection rules: push only, no timed reads
      assert.equal(events.find(e => e.state === 'SUBMITTING').atMs, 0);
      assert.equal(virtualMs, 400);
      assert.equal(baselineRequests * requestCostMs + baselineWaitMs - virtualMs, 3000);
      assert.equal(c.state, 'CONFIRMED'); assert.equal(c.pending, null); assert.equal(c.snapshot, after);
    });
  }
});
test('confirmed deposit and withdraw keep stale readback pending until explicit player check', async () => {
  for (const operation of ['DEPOSIT', 'WITHDRAW']) {
    const s = snapshot(), p = intent(s, operation), { after, receipt } = syntheticTransfer(s, p);
    const events = [], waits = [];
    let posts = 0, commandReads = 0, projectionReads = 0;
    const c = new KafraController({ storage: store(), newId: () => commandId,
      wait: async ms => { waits.push(ms); }, update: (state, data) => events.push({ state, data }),
      request: async (path, options) => {
        if (options?.method === 'POST') { posts++; return {}; }
        if (path === '/api/kafra') return ++projectionReads === 1 ?
          { ...after, consistent: false, available: false, reason: 'KAFRA_READBACK_STALE' } : after;
        commandReads++;
        return { command: { commandId, action: p.action, status: 'CONFIRMED',
          resultingRevision: receipt.resultingRevision, receipt } };
      } });
    c.snapshot = s;
    const row = (operation === 'DEPOSIT' ? s.inventory : s.storage)[1];
    await c.submit(row, operation, 2);
    // v0.4.1 + connection rules 1/2/8 retire the historical 13 timed full-state reads.
    assert.equal(c.state,'UNCERTAIN');assert.equal(c.pending.commandId,commandId);assert.equal(projectionReads,1);assert.deepEqual(waits,[]);
    await c.check(); // explicit player action resumes the same persisted intent
    assert.equal(c.state, 'CONFIRMED');
    assert.equal(c.pending, null);
    assert.equal(c.snapshot, after);
    assert.equal(events.at(-1).data, after);
    assert.equal(posts, 1);
    assert.equal(commandReads, 2);
    assert.equal(projectionReads, 2);
    assert.deepEqual(waits, []);
  }
});
test('uncertain refreshes both sides, persists intent and resumes by GET only', async () => {
  const s = snapshot(), saved = store(); let posts = 0, reads = 0;
  const request = async (path, options) => {
    if (options?.method === 'POST') { posts++; return {}; }
    if (path === '/api/kafra') { reads++; return s; }
    // G8L-211 W2-B rule A1: the DB reason (not the receipt's own outcome) makes the row UNCERTAIN.
    return { command: { commandId, action: 'service_storage_deposit', status: 'ACCEPTED', reasonCode: 'STORAGE_RESULT_UNKNOWN', receipt: {
      commandId, accountId: 8, charId: 7, storId: 0, operation: 'DEPOSIT', outcome: 'UNCERTAIN', reason: 'STORAGE_RESULT_UNKNOWN' } } };
  };
  const c = new KafraController({ storage: saved, request, newId: () => commandId }); c.snapshot = s;
  await c.submit(s.inventory[1], 'DEPOSIT', 2); assert.equal(c.state, 'UNCERTAIN');
  assert.equal(await c.submit(s.inventory[1], 'DEPOSIT', 2), false);
  const resumed = new KafraController({ storage: saved, request }); await resumed.open();
  assert.equal(posts, 1); assert.ok(reads >= 2); assert.equal(resumed.pending.commandId, commandId);
});
test('rejection reads current projections without locally moving items', async () => {
  const s = snapshot(); const c = new KafraController({ storage: store(), newId: () => commandId,
    request: async (path, options) => options?.method === 'POST' ? {} : path === '/api/kafra' ? s :
      { command: { commandId, action: 'service_storage_withdraw', status: 'REJECTED', reasonCode: 'INVENTORY_CAPACITY_REJECTED' } } });
  c.snapshot = s; await c.submit(s.storage[1], 'WITHDRAW', 1);
  assert.equal(c.state, 'REJECTED'); assert.equal(c.pending, null); assert.equal(c.snapshot.storage[1].amount, 4);
});
test('full capacity is display data, server decides admission; same IDs remain distinct', () => {
  const s = snapshot(); s.capacity = s.usedSlots;
  assert.doesNotThrow(() => intent(s)); assert.notEqual(itemLabel(s.inventory[0]), itemLabel(s.inventory[1]));
});
test('authenticated route, Native receipt parser and preflight precede insertion; shared Merchant unchanged', () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  assert.match(source, /url.pathname === '\/api\/kafra'[\s\S]*?if \(!account\) throw new HttpError\(401/);
  assert.match(source, /readServerAgentReadModel\(charId, true\)/);
  assert.match(source, /parseKafraReceipt\(value\)/);assert.match(source,/JSON.parse\(decodeHexText\(hex\)\)/);
  assert.ok(source.indexOf('if (existingHash !== payloadHash)') < source.indexOf('validateKafraSelection(await'));
  assert.match(source, /split\('\\t'\)\[11\]/);
});
test('actual enqueue function binds owner, deduplicates before stale-readback check, rejects changed intent', async () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('async function queueOwnershipCommand(');
  const body = source.slice(start, source.indexOf('\n}', start) + 2);
  const coreStart = source.indexOf('async function queueServiceEntryCommand(');
  const core = source.slice(coreStart, source.indexOf('\n}', coreStart) + 2);
  assert.ok(coreStart >= 0);
  const s = snapshot(), p = intent(s); let row = null, reads = 0, inserts = 0;
  const errorStart = source.indexOf('class HttpError extends Error {');
  const errorClass = source.slice(errorStart, source.indexOf('\nconst serviceEntryAdmission', errorStart));
  const insertStart=source.indexOf('function buildAgentCommandInsertSql(');
  const insert=source.slice(insertStart,source.indexOf('\n}',insertStart)+2);
  const viewStart = source.indexOf('async function getOwnershipCommandView(');
  const view = source.slice(viewStart, insertStart);
  const sql = async query => {
    if (query.startsWith('SELECT c.command_id,c.char_id')) {
      assert.ok(query.includes(`c.command_id IN ('${commandId}')`));
      const privateView = query.includes('c.payload_hash,s.account_id');
      assert.equal(query, privateView ? commandViewSql({ids: [commandId], admission: true}) : commandViewSql({ids: [commandId], charId: 7, accountId: 8}));
      if (privateView) assert.match(query, /LIMIT 1;/);
      else assert.match(query, /c.char_id=7 AND s.account_id=8;/);
      return row ? [commandId, 7, p.action, 20, row.command.status, '', '', '', '', 17, '', ...(privateView ? [row.hash, 8] : [])].join('\t') : '';
    }
    if (query.startsWith('INSERT IGNORE')) {
      assert.match(query, /'QUEUED',CURRENT_TIMESTAMP\(3\)\); SELECT ROW_COUNT\(\), LAST_INSERT_ID\(\);$/);
      const hash = query.match(/','([0-9a-f]{64})',20,'QUEUED'/)?.[1]; assert.ok(hash);
      if (row) return '0\t17';
      inserts++;
      row = { hash, command: { commandId, action: p.action, expectedRevision: 20, status: 'QUEUED' } }; return '1\t17';
    }
    throw new Error(query);
  };
  const broker = {expectWake(){}};
  const push = createCommandResultPush({sql, broker});
  const rawEnqueue = runInNewContext(`${errorClass}\n${core}\n${view}\n${insert}\nconst STATE_REVISION = Symbol('push-mirror.revision');\n(${body})`, {
    Number, String, JSON, Set, activeRequestIntent, commandWriteGrant, enqueueCommand, buildCommandView, allocationPayload, SERVER_AGENT_OWNER,
    isGachaAction:()=>false,AUCTION_ACTIONS:{},CHAT_ACTIONS:new Set(),EMOTION_ACTIONS:new Set(),VOICE_ACTION:'voice_message',
    commandResultPush:push,stateSseBroker:broker,notifyPersistentAgentCommand(){},
    farmOperations: { assertCurrent() {}, recordActivation() { throw new Error('unexpected farm activation'); } },
    ownershipActions: new Set(['service_storage_deposit','service_storage_withdraw']), rolloutGatedActions: new Set(),
    runtimeMode: 'isolated-test', isKafraAction, normalizeKafraPayload, validateKafraSelection, createHash, randomUUID,
    commandIdPattern: /^[0-9a-f-]{36}$/i, escapeSql: v => v.replaceAll("'", "''"),
    recordRolloutEvent: async () => {}, readKafraSnapshot: async () => { reads++; return s; }, sql,
  });
  const gate = createCommandGate({mode: 'enforce'});
  const enqueue = (actor, charId, payload) => gate.dispatch({method: 'POST', path: `/api/ro/agents/${charId}/ownership/commands`, body: payload},
    () => rawEnqueue(actor, charId, payload));
  const owner = { characterId: 7, accountId: 8 };
  await assert.rejects(enqueue({ ...owner, characterId: 9 }, 7, p), /ownership_conflict/);
  await assert.rejects(enqueue(owner, 7, { ...p, commandId: undefined }), /invalid_command_id/);
  const queued = await enqueue(owner, 7, p); assert.equal(queued.seq, 17); assert.equal(inserts, 1); assert.equal(reads, 1);
  s.storageGeneration++; row.command.status = 'CONFIRMED';
  assert.equal((await enqueue(owner, 7, p)).status, 'CONFIRMED');
  assert.equal((await enqueue(owner, 7, { ...p,
    itemIdentity: Object.fromEntries(Object.entries(p.itemIdentity).reverse()) })).status, 'CONFIRMED');
  assert.equal(inserts, 1); assert.equal(reads, 1);
  await assert.rejects(enqueue(owner, 7, { ...p, quantity: 1 }), /idempotency_conflict/);
  assert.equal(inserts, 1);
});
test('actual extended inventory reader consumes identity column and retains the existing model', async () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  const fn = name => { const start = source.indexOf(name); return source.slice(start, source.indexOf('\n}', start) + 2); };
  const parser = runInNewContext(`(${fn('function parseLiveInventoryRows(')})`);
  const row = snapshot().inventory[1];
  const raw = [4,10,501,5,0,1,1,0,0,0,0,Buffer.from(JSON.stringify(row.itemIdentity)).toString('hex')].join('\t');
  const read = runInNewContext(`(${fn('async function readServerAgentReadModel(')})`, {
    Number, JSON, Promise, parseLiveInventoryRows: parser, parseLiveCharacterRow: () => ({}),
    parseLiveSkillRows: () => [], parseLiveEntityRows: () => [], parseLiveQuestRows: () => [],
    decodeHexText: v => Buffer.from(v, 'hex').toString(), persistentAgentReadModelSchemaUnavailable: () => false,
    sql: async q => q.includes('FROM persistent_agent_live_inventory') ? raw : '' });
  const model = await read(7, true);
  assert.equal(model.inventory[0].inventoryIndex, 4);
  assert.equal(JSON.stringify(model.inventory[0].itemIdentity), JSON.stringify(row.itemIdentity));
});
test('network loss retains pending intent; storage failure sends nothing', async () => {
  const s = snapshot(); let posts = 0;
  const c = new KafraController({ storage: store(), newId: () => commandId,
    request: async (path, options) => { if (options?.method === 'POST') { posts++; throw new Error('network'); } return s; } });
  c.snapshot = s; await c.submit(s.inventory[1], 'DEPOSIT', 2);
  assert.equal(c.state, 'UNCERTAIN'); assert.equal(c.pending.commandId, commandId); assert.equal(posts, 1);
  const broken = new KafraController({ storage: { setItem: () => { throw new Error('storage disabled'); } },
    newId: () => commandId, request: async (path, options) => { if (options?.method === 'POST') posts++; return s; } });
  broken.snapshot = s; await broken.submit(s.inventory[1], 'DEPOSIT', 2); assert.equal(posts, 1);
});
// A contradictory receipt cannot turn a REJECTED status into success or overwrite the last authoritative rows.
test('a REJECTED status decides over a contradictory receipt without reading or replacing authority', async () => {
  const s = snapshot(), p = intent(s), { after, receipt } = syntheticTransfer(s, p);
  let reads = 0;
  const c = new KafraController({ storage: store(), newId: () => commandId, wait: async () => {},
    request: async (path, options) => options?.method === 'POST' ? {} : path === '/api/kafra' ? (reads++, after) :
      { command: { commandId, action: p.action, status: 'REJECTED', receipt } } });
  c.snapshot = s; await c.submit(s.inventory[1], 'DEPOSIT', 2);
  assert.equal(c.state, 'REJECTED'); assert.equal(c.pending, null); assert.equal(reads, 0); assert.equal(c.snapshot, s);
});
test('confirmed command waits for both readbacks and matching resulting revision', async () => {
  const s = snapshot(), p = intent(s), { after, receipt } = syntheticTransfer(s, p);
  for (const mismatch of ['storage', 'revision']) {
    const c = new KafraController({ storage: store(), newId: () => commandId, wait: async () => {},
      request: async (path, options) => options?.method === 'POST' ? {} : path === '/api/kafra'
        ? { ...after, storageGeneration: mismatch === 'storage' ? s.storageGeneration : after.storageGeneration }
        : { command: { commandId, action: p.action, status: 'CONFIRMED', receipt,
          resultingRevision: mismatch === 'revision' ? 999 : receipt.resultingRevision } } });
    c.snapshot = s; await c.submit(s.inventory[1], 'DEPOSIT', 2);
    assert.equal(c.state, 'UNCERTAIN'); assert.equal(c.pending.commandId, commandId);
  }
});
