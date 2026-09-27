import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { canonical, digest, newLedger, reduceBaton, validateLedger, sealLedger, gateManifest, assertLeaseFence } from '../baton-ledger.mjs';
import { isolatedStore, assertIsolatedRoot } from '../baton-ledger-isolated-store.mjs';
import { createIsolatedBatonLeaseAdapter, claimDeploymentLease } from '../production-deployment-state.mjs';

let count = 0;
const groups = {};
const now = '2026-09-27T00:00:00.000Z';
const pc = { actor_id: 'PC', role: 'PC' };
const worker = actor_id => ({ actor_id, role: 'WORKER' });
const roots = [];
const root = () => { const p = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'baton-fixture-')); roots.push(p); return p; };
async function test(group, name, fn) {
  await fn(); count++; groups[group] = (groups[group] || 0) + 1; process.stdout.write(`PASS ${count} [${group}] ${name}\n`);
}
class Fixture {
  constructor(id = 'TASK') { this.id = id; this.s = newLedger('PC'); this.blobs = new Map(); this.scope = this.save({ scope: 'Phase2A only' }); }
  save(value) { const bytes = Buffer.isBuffer(value) ? value : Buffer.from(canonical(value)); const hash = digest(bytes); this.blobs.set(hash, bytes); return hash; }
  get t() { return this.s.tasks[this.id]; }
  build(kind, body, principal = pc, overrides = {}) {
    return { kind, TASK_ID: this.id, expected_epoch: this.t?.baton_epoch ?? null, expected_owner: this.t?.owner ?? null,
      expected_revision: this.t?.revision ?? null, actor_id: principal.actor_id, operation_id: randomUUID(), body_hash: this.save(body), ...overrides };
  }
  apply(request, principal = pc, time = now) {
    const result = reduceBaton(this.s, request, principal, h => this.blobs.get(h), time); this.s = result.state; return result.result;
  }
  send(kind, body, principal = pc, overrides, time) { return this.apply(this.build(kind, body, principal, overrides), principal, time); }
  create() { this.send('CREATE', { WORKLINE_ID: 'B', current_phase: 'BUILD', scope_ref: this.scope }); return this; }
  offer(to = 'B') {
    const HANDOFF_ID = randomUUID();
    this.send('OFFER', { HANDOFF_ID, to_owner: to, scope_ref: this.scope, manifest_hash: gateManifest(this.t), evidence_refs: [this.scope] });
    return HANDOFF_ID;
  }
  ack(id) { const h = this.t.handoffs[id]; return this.send('RECEIVER_ACK', { HANDOFF_ID: id, offer_hash: h.offer_hash }, worker(h.to_owner)); }
  commit(id) {
    return this.send('TRANSFER_COMMIT', { HANDOFF_ID: id, quiescence_ref: this.save({ TASK_ID: this.id, owner: this.t.owner,
      baton_epoch: this.t.baton_epoch, manifest_hash: gateManifest(this.t) }) });
  }
  transfer(to = 'B') { const h = this.offer(to); this.ack(h); this.commit(h); return h; }
  gate(name = 'SOURCE_PASS') { this.send('RECORD_GATE', { gate_id: name, result: 'PASS', source_sha: 'a'.repeat(40), scope_hash: this.scope,
    environment: 'ISOLATED', evidence_ref: this.save({ tests: 'actual fixture evidence' }), verified_at: now }, this.t.owner === 'PC' ? pc : worker(this.t.owner)); }
  final() {
    const body = { RETURN_ID: randomUUID(), evidence_ref: this.scope };
    this.send('FINAL_RETURN', body, this.t.owner === 'PC' ? pc : worker(this.t.owner)); return body;
  }
  accept(disposition = 'ACCEPT', extra = {}) { return this.send('PC_ACK', { RETURN_ID: this.t.RETURN_ID, return_body_hash: this.t.return_body_hash, disposition, reason: 'verified', ...extra }); }
  rejects(fn, expected) { const before = canonical(this.s); assert.throws(fn, expected); assert.equal(canonical(this.s), before, 'rejection must not mutate snapshot'); }
  packet(mode, extra = {}) { return { mode, authority_id: 'PC', principal: pc, now, evidence: [...this.blobs].map(([hash, bytes]) => ({ hash, base64: bytes.toString('base64') })), ...extra }; }
}

try {
  await test('critical', '1 ACK without commit grants receiver no execution', () => {
    const f = new Fixture().create(); const h = f.offer(); f.ack(h);
    assert.equal(f.t.owner, 'PC'); assert.equal(f.t.baton_epoch, 0);
    f.rejects(() => f.send('RESERVE_ACTION', { step: 'BUILD' }, worker('B')), /OWNER_REQUIRED/);
    f.rejects(() => f.send('RESERVE_ACTION', { step: 'BUILD' }), /ACTION_NOT_ADMITTED/);
    f.commit(h); assert.equal(f.t.owner, 'B'); assert.equal(f.t.baton_epoch, 1);
    f.send('RESERVE_ACTION', { step: 'BUILD' }, worker('B'));
  });
  await test('critical', '2 delayed cancelled H1 cannot change committed H2', () => {
    const f = new Fixture().create(); const h1 = f.offer('B');
    const oldAck = f.build('RECEIVER_ACK', { HANDOFF_ID: h1, offer_hash: f.t.handoffs[h1].offer_hash }, worker('B'));
    const oldCommit = f.build('TRANSFER_COMMIT', { HANDOFF_ID: h1, quiescence_ref: f.scope });
    f.send('CANCEL_OFFER', { HANDOFF_ID: h1, reason: 'superseded' }); f.transfer('C');
    f.rejects(() => f.apply(oldAck, worker('B')), /STALE_EPOCH_OR_OWNER/);
    f.rejects(() => f.apply(oldCommit), /STALE_EPOCH_OR_OWNER/);
    assert.equal(f.t.owner, 'C'); assert.equal(f.t.baton_epoch, 1);
  });
  await test('critical', '3 duplicate commit has one epoch transition and original receipt', () => {
    const f = new Fixture().create(); const h = f.offer(); f.ack(h); const result = f.commit(h); const before = canonical(f.s);
    const duplicate = f.send('TRANSFER_COMMIT', { HANDOFF_ID: h });
    assert.deepEqual(duplicate.receipt, result.receipt); assert.equal(duplicate.EXECUTION_AUTHORIZED, false);
    assert.equal(canonical(f.s), before); assert.equal(f.t.epoch_history.length, 1);
  });
  await test('critical', '4 RETURN dedupe and body conflict, one downstream intent', () => {
    const f = new Fixture().create(); const body = f.final(); const before = canonical(f.s);
    assert.equal(f.send('FINAL_RETURN', body).replay, true); assert.equal(canonical(f.s), before);
    f.rejects(() => f.send('FINAL_RETURN', { ...body, edited: true }), /ID_BODY_CONFLICT/);
    const ack = f.accept(); const closed = canonical(f.s); const duplicate = f.accept();
    assert.deepEqual(duplicate.receipt, ack.receipt); assert.equal(canonical(f.s), closed);
    assert.equal(Object.values(f.s.outbox).filter(o => o.kind === 'PC_ACK').length, 1);
  });
  await test('critical', '5 notification failure preserves return, owner and PASS', () => {
    const f = new Fixture().create(); f.gate(); const gates = canonical(f.t.completed_gates); f.final();
    const key = f.t.returns[f.t.RETURN_ID].outbox_key;
    const attempt = f.send('OUTBOX_ATTEMPT', { key });
    f.send('OUTBOX_RESULT', { key, attempt_id: attempt.receipt.operation_id, delivered: false, error: 'PC_BUSY' });
    assert.equal(f.t.state, 'RETURN_PENDING'); assert.equal(f.t.owner, 'PC'); assert.equal(canonical(f.t.completed_gates), gates);
    f.rejects(() => f.send('RESERVE_ACTION', { step: 'NEXT_SCOPE' }), /ACTION_NOT_ADMITTED/);
    f.rejects(() => f.offer('replacement'), /ACTION_NOT_ADMITTED/);
  });
  await test('critical', '6 stale worker mutation fails closed after transfer', () => {
    const f = new Fixture().create(); const request = f.build('RESERVE_ACTION', { step: 'BUILD' }); f.transfer();
    f.rejects(() => f.apply(request), /STALE_EPOCH_OR_OWNER/);
    f.rejects(() => f.send('RESERVE_ACTION', { step: 'BUILD' }), /OWNER_REQUIRED/);
  });
  await test('critical', '7 retired task cannot acquire or reacquire lease', () => {
    const f = new Fixture().create(); f.final(); f.accept();
    f.rejects(() => f.send('LEASE_RESERVE', { lease_id: randomUUID(), candidate_sha: 'a'.repeat(40), scope: 'WEB', authorization_ref: f.scope }), /TASK_RETIRED/);
    assert.throws(() => assertLeaseFence(f.t, {}, null), /TASK_RETIRED/);
  });
  await test('critical', '8 wrong owner or epoch rejected for lease reserve', () => {
    const f = new Fixture().create(); f.transfer();
    const body = { lease_id: randomUUID(), candidate_sha: 'a'.repeat(40), scope: 'WEB', authorization_ref: f.scope };
    f.rejects(() => f.send('LEASE_RESERVE', body, pc, { expected_owner: 'OTHER' }), /STALE_EPOCH_OR_OWNER/);
    f.rejects(() => f.send('LEASE_RESERVE', body, pc, { expected_epoch: 0 }), /STALE_EPOCH_OR_OWNER/);
    f.rejects(() => f.send('LEASE_RESERVE', body, worker('B')), /PC_AUTHORITY_REQUIRED/);
  });
  await test('critical', '9 gates remain byte-equivalent through continuation and handoff', () => {
    const f = new Fixture().create(); f.gate(); const gates = canonical(f.t.completed_gates); f.transfer();
    f.send('PROGRESS', { current_phase: 'TEST', continue_work: true, evidence_ref: f.scope }, worker('B'));
    assert.equal(canonical(f.t.completed_gates), gates);
    f.send('INVALIDATE_GATE', { gate_id: 'SOURCE_PASS', reason: 'new source', evidence_ref: f.scope });
    assert.equal(canonical(f.t.completed_gates), gates); assert.equal(f.t.gate_invalidations.length, 1);
  });
  await test('cas', 'concurrent requests using one revision admit exactly one', () => {
    const f = new Fixture().create(); const a = f.build('RESERVE_ACTION', { step: 'A' }); const b = f.build('RESERVE_ACTION', { step: 'B' });
    f.apply(a); f.rejects(() => f.apply(b), /CAS_CONFLICT/); assert.equal(Object.keys(f.t.in_flight).length, 1);
  });
  await test('cas', 'worker cannot impersonate PC or transfer with ACK', () => {
    const f = new Fixture().create(); const r = f.build('WAIT', { reason: 'test' });
    f.rejects(() => f.apply(r, worker('B')), /ACTOR_CHANNEL_MISMATCH/);
    const h = f.offer(); f.ack(h);
    f.rejects(() => f.send('TRANSFER_COMMIT', { HANDOFF_ID: h }, worker('B')), /PC_AUTHORITY_REQUIRED/);
  });
  await test('handoff', 'action reservation prevents commit until verified completion', () => {
    const f = new Fixture().create(); const reservation = f.send('RESERVE_ACTION', { step: 'BUILD' }).receipt.operation_id;
    const h = f.offer(); f.ack(h); f.rejects(() => f.commit(h), /TASK_NOT_QUIESCENT/);
    f.send('COMPLETE_ACTION', { reservation_id: reservation, outcome: 'COMPLETED', evidence_ref: f.scope }); f.commit(h);
  });
  await test('handoff', 'changed gate manifest requires cancelling and fresh ACK', () => {
    const f = new Fixture().create(); const h = f.offer(); f.ack(h); f.gate();
    f.rejects(() => f.commit(h), /MANIFEST_CHANGED/);
    f.send('CANCEL_OFFER', { HANDOFF_ID: h, reason: 'new gate' }); f.transfer();
  });
  await test('handoff', 'global handoff ID cannot be reused across tasks', () => {
    const f = new Fixture().create(); const h = f.transfer(); f.id = 'OTHER'; f.create();
    f.rejects(() => f.send('OFFER', { HANDOFF_ID: h, to_owner: 'C', scope_ref: f.scope, manifest_hash: gateManifest(f.t), evidence_refs: [] }), /CROSS_TASK_ID_REUSE/);
  });
  await test('return', 'new return ID cannot bypass pending return', () => {
    const f = new Fixture().create(); f.final(); f.rejects(() => f.final(), /RETURN_NOT_ADMITTED/);
  });
  await test('return', 'reject retains owner, revised return resets current ACK', () => {
    const f = new Fixture().create(); f.final(); const old = f.t.RETURN_ID; f.accept('REJECT');
    assert.equal(f.t.owner, 'PC'); assert.equal(f.t.state, 'WAITING'); assert.equal(f.t.PROJECT_CONTROL_ACK, 'RECEIVED');
    f.send('RESUME', { evidence_ref: f.scope });
    f.send('FINAL_RETURN', { RETURN_ID: randomUUID(), supersedes_return_id: old, evidence_ref: f.scope });
    assert.equal(f.t.PROJECT_CONTROL_ACK, 'NONE'); assert.ok(f.t.returns[old].pc_ack);
  });
  await test('return', 'supersede is absorbing and target intent fixed', () => {
    const f = new Fixture().create(); f.final(); f.accept('SUPERSEDE', { successor_task_id: 'NEXT' });
    assert.equal(f.t.owner, null); assert.equal(f.t.terminal.successor_task_id, 'NEXT');
    f.rejects(() => f.send('RESUME', { evidence_ref: f.scope }), /TASK_RETIRED/);
    f.rejects(() => f.accept('SUPERSEDE', { successor_task_id: 'DIFFERENT' }), /ID_BODY_CONFLICT/);
  });
  await test('return', 'recovery return needs PC, quarantine and no unknown action', () => {
    const f = new Fixture().create(); f.transfer();
    const r = f.send('RESERVE_ACTION', { step: 'BUILD' }, worker('B')).receipt.operation_id;
    f.send('QUARANTINE', { reason: 'actor lost' });
    const body = { RETURN_ID: randomUUID(), recovery_ref: f.save({ TASK_ID: f.id, owner: f.t.owner, baton_epoch: f.t.baton_epoch,
      scope_ref: f.scope, actor_stopped: true, lease_reconciled: true }), evidence_ref: f.scope };
    f.rejects(() => f.send('RECOVERY_RETURN', body), /TASK_NOT_QUIESCENT/);
    f.send('COMPLETE_ACTION', { reservation_id: r, outcome: 'ZERO_EFFECT', evidence_ref: f.scope });
    f.send('RECOVERY_RETURN', body); f.accept(); assert.equal(f.t.state, 'CLOSED');
  });
  await test('decision', 'decision true allows only independent steps; answer keeps owner', () => {
    const f = new Fixture().create(); const request_id = randomUUID();
    f.send('DECISION_REQUEST', { request_id, continue_work: true, blocking_steps: ['DEPLOY'], continue_allowed_steps: ['TEST'] });
    f.rejects(() => f.send('RESERVE_ACTION', { step: 'DEPLOY' }), /DECISION_BLOCKS_STEP/);
    f.send('RESERVE_ACTION', { step: 'TEST' }); const owner = f.t.owner;
    f.send('DECISION_ANSWER', { request_id, request_body_hash: f.t.decision.body_hash, answer_ref: f.scope }); assert.equal(f.t.owner, owner);
  });
  await test('decision', 'decision false stops admission without releasing owner', () => {
    const f = new Fixture().create(); f.send('DECISION_REQUEST', { request_id: randomUUID(), continue_work: false, blocking_steps: ['ALL'], continue_allowed_steps: [] });
    f.rejects(() => f.send('RESERVE_ACTION', { step: 'TEST' }), /ACTION_NOT_ADMITTED/); assert.equal(f.t.owner, 'PC');
  });
  await test('state', 'nested waiting quarantine restores waiting before active', () => {
    const f = new Fixture().create(); f.send('WAIT', { reason: 'external dependency' }); f.send('QUARANTINE', { reason: 'unknown state' });
    f.send('RESUME', { evidence_ref: f.scope }); assert.equal(f.t.state, 'WAITING'); assert.equal(f.t.wait_reason, 'external dependency');
    f.send('RESUME', { evidence_ref: f.scope }); assert.equal(f.t.state, 'ACTIVE');
  });
  await test('outbox', 'budget uses 10/30/60 seconds then quarantines, preserving return', () => {
    const f = new Fixture().create(); f.gate(); f.final(); const key = f.t.returns[f.t.RETURN_ID].outbox_key;
    let clock = now;
    for (let i = 0; i < 4; i++) {
      const attempt = f.send('OUTBOX_ATTEMPT', { key }, pc, undefined, clock);
      f.send('OUTBOX_RESULT', { key, attempt_id: attempt.receipt.operation_id, delivered: false }, pc, undefined, clock);
      if (i < 3) f.rejects(() => f.send('OUTBOX_ATTEMPT', { key }, pc, undefined, clock), /RETRY_NOT_ADMITTED/);
      clock = f.s.outbox[key].next_attempt_at;
    }
    assert.equal(f.t.state, 'QUARANTINED'); assert.equal(f.t.baton_state, 'RETURN_PENDING'); assert.equal(f.t.owner, 'PC');
    assert.equal(f.s.outbox[key].attempts, 4); assert.equal(f.t.completed_gates.length, 1);
    f.rejects(() => f.send('OUTBOX_ATTEMPT', { key }, pc, undefined, clock), /RETRY_NOT_ADMITTED/);
    f.accept(); assert.equal(f.t.state, 'CLOSED');
  });
  await test('outbox', 'terminal notification retry does not mutate terminal task', () => {
    const f = new Fixture().create(); f.final(); const ack = f.accept(); const key = ack.receipt.downstream_dispatch_key;
    const task = canonical(f.t); let clock = now;
    for (let i = 0; i < 4; i++) {
      const attempt = f.send('OUTBOX_ATTEMPT', { key }, pc, undefined, clock);
      f.send('OUTBOX_RESULT', { key, attempt_id: attempt.receipt.operation_id, delivered: false }, pc, undefined, clock);
      clock = f.s.outbox[key].next_attempt_at;
    }
    assert.equal(canonical(f.t), task); assert.equal(f.s.outbox[key].delivery_status, 'QUARANTINED');
  });
  await test('outbox', 'Chat delivery success is not PC ACK', () => {
    const f = new Fixture().create(); f.final(); const key = f.t.returns[f.t.RETURN_ID].outbox_key;
    const attempt = f.send('OUTBOX_ATTEMPT', { key });
    f.send('OUTBOX_RESULT', { key, attempt_id: attempt.receipt.operation_id, delivered: true, ack_ref: f.scope });
    assert.equal(f.t.PROJECT_CONTROL_ACK, 'NONE'); assert.equal(f.t.state, 'RETURN_PENDING');
  });
  await test('outbox', 'lost final send result quarantines without a fifth send', () => {
    const f = new Fixture().create(); f.final(); const key = f.t.returns[f.t.RETURN_ID].outbox_key; let clock = now;
    for (let i = 0; i < 4; i++) { f.send('OUTBOX_ATTEMPT', { key }, pc, undefined, clock); clock = f.s.outbox[key].next_attempt_at; }
    f.send('OUTBOX_EXHAUSTED', { key }, pc, undefined, clock);
    assert.equal(f.t.state, 'QUARANTINED'); assert.equal(f.s.outbox[key].attempts, 4);
    f.rejects(() => f.send('OUTBOX_ATTEMPT', { key }, pc, undefined, clock), /RETRY_NOT_ADMITTED/);
  });
  await test('outbox', 'dispatch consumption is durable, single key, never creates a second task', () => {
    const f = new Fixture().create(); f.final(); const key = f.accept('SUPERSEDE', { successor_task_id: 'NEXT' }).receipt.downstream_dispatch_key;
    const r = f.build('OUTBOX_CONSUMED', { key, target_task_id: 'NEXT', ack_ref: f.scope });
    f.apply(r); assert.equal(f.apply(r).replay, true); assert.equal(Object.keys(f.s.tasks).length, 1);
    f.rejects(() => f.send('OUTBOX_CONSUMED', { key, target_task_id: 'OTHER', ack_ref: f.scope }), /DISPATCH_CONFLICT/);
  });
  await test('dedupe', 'same operation ID body change hard conflicts and receipts are read only', () => {
    const f = new Fixture().create(); const r = f.build('RESERVE_ACTION', { step: 'TEST' }); f.apply(r); const before = canonical(f.s);
    assert.equal(f.apply(r).EXECUTION_AUTHORIZED, false); assert.equal(canonical(f.s), before);
    f.rejects(() => f.apply({ ...r, body_hash: f.save({ step: 'DIFFERENT' }) }), /ID_BODY_CONFLICT/);
  });
  await test('corruption', 'checksum, invalid enum, conflict and missing evidence fail closed', () => {
    const f = new Fixture().create();
    const badHash = structuredClone(f.s); badHash.tasks.TASK.owner = 'EVIL';
    assert.throws(() => validateLedger(badHash, h => f.blobs.get(h)), /LEDGER_HASH_MISMATCH/);
    const badState = structuredClone(f.s); badState.tasks.TASK.state = 'UNKNOWN';
    assert.throws(() => validateLedger(sealLedger(badState), h => f.blobs.get(h)), /STATE_INVALID/);
    const badEpoch = structuredClone(f.s); badEpoch.tasks.TASK.baton_epoch = 2;
    assert.throws(() => validateLedger(sealLedger(badEpoch), h => f.blobs.get(h)), /EPOCH_HISTORY_CONFLICT/);
    assert.throws(() => validateLedger(f.s, () => null), /EVIDENCE_UNAVAILABLE/);
  });
  await test('corruption', 'counter overflow and invalid IDs are rejected', () => {
    const f = new Fixture().create(); const s = structuredClone(f.s); s.tasks.TASK.revision = Number.MAX_SAFE_INTEGER; f.s = sealLedger(s);
    f.rejects(() => f.send('WAIT', { reason: 'test' }), /COUNTER_OVERFLOW/);
    f.rejects(() => f.send('WAIT', { reason: 'test' }, pc, { operation_id: 'not-uuid' }), /REQUEST_INVALID/);
  });
  await test('dedupe', 'handoff body conflict and global return ID reuse rejected', () => {
    const f = new Fixture().create(); const hid = f.offer();
    f.rejects(() => f.send('OFFER', { HANDOFF_ID: hid, to_owner: 'C' }), /ID_BODY_CONFLICT/);
    f.send('CANCEL_OFFER', { HANDOFF_ID: hid, reason: 'test' }); const body = f.final();
    f.id = 'OTHER'; f.create(); f.rejects(() => f.send('FINAL_RETURN', body), /CROSS_TASK_ID_REUSE/);
  });
  await test('cas', 'future epoch and owner history corruption rejected', () => {
    const f = new Fixture().create(); f.rejects(() => f.send('WAIT', { reason: 'test' }, pc, { expected_epoch: 1 }), /STALE_EPOCH_OR_OWNER/);
    const bad = structuredClone(f.s); bad.tasks.TASK.owner = 'B';
    assert.throws(() => validateLedger(sealLedger(bad), h => f.blobs.get(h)), /OWNER_HISTORY_CONFLICT/);
  });

  function leaseFixture() {
    const f = new Fixture().create(); f.transfer(); const isolated = root();
    const identity = { TASK_ID: f.id, owner: 'B', baton_epoch: 1, lease_id: randomUUID() };
    const lease = { owner_task_id: f.id, owner: 'B', baton_epoch: 1, lease_id: identity.lease_id, status: 'ACTIVE',
      web_deploy_git_sha: 'a'.repeat(40), native_deploy_git_sha: 'b'.repeat(40), target_scope: 'WEB', emergency: false };
    const requests = new Map();
    const rawAdapter = createIsolatedBatonLeaseAdapter({ productionRoot: isolated, readTask: () => f.t,
      pcRequest: (kind, body) => f.send(kind, body), ownerRequest: (kind, body, operation_id) => {
        if (!operation_id) return f.send(kind, body, worker('B'));
        // The transport retries original bytes/CAS fields, never regenerating the envelope.
        if (!requests.has(operation_id)) requests.set(operation_id, f.build(kind, body, worker('B'), { operation_id }));
        return f.apply(requests.get(operation_id), worker('B'));
      }, evidence: v => f.save(v) });
    const adapter = { ...rawAdapter, perform: args => rawAdapter.perform({ operation_id: randomUUID(), ...args }) };
    const acquire = () => adapter.acquire({ identity, lease, authorization_ref: f.scope, precheck: () => true, operation_id: randomUUID() });
    return { f, isolated, identity, lease, adapter, acquire };
  }
  await test('lease', 'real isolated atomic claim plus reserved intent prevents transfer/return', () => {
    const l = leaseFixture(); l.acquire(); assert.equal(l.f.t.production_lease.status, 'ACTIVE');
    const h = l.f.offer('C'); l.f.ack(h); l.f.rejects(() => l.f.commit(h), /TASK_NOT_QUIESCENT/);
    l.f.send('CANCEL_OFFER', { HANDOFF_ID: h, reason: 'lease active' });
    l.f.rejects(() => l.f.final(), /TASK_NOT_QUIESCENT/);
    assert.throws(l.acquire, /LEASE_REACQUIRE_BLOCKED/);
  });
  await test('lease', 'all wrong tuple fields reject before effect', () => {
    for (const change of [{ owner: 'C' }, { baton_epoch: 0 }, { TASK_ID: 'OTHER' }, { lease_id: randomUUID() }]) {
      const l = leaseFixture(); l.acquire(); let effects = 0;
      assert.throws(() => l.adapter.perform({ identity: { ...l.identity, ...change }, action: 'deploy', effect: () => { effects++; } }), /STALE_EPOCH_OR_OWNER|LEASE_IDENTITY_MISMATCH/);
      assert.equal(effects, 0);
    }
  });
  await test('lease', 'legacy unfenced lease cannot be adopted', () => {
    const l = leaseFixture(); l.acquire(); const file = path.join(l.isolated, 'production-deployment-lease/lease.json');
    const old = JSON.parse(fs.readFileSync(file)); delete old.baton_epoch; fs.writeFileSync(file, JSON.stringify(old));
    assert.throws(() => l.adapter.perform({ identity: l.identity, action: 'rollback', effect: () => assert.fail('no effect') }), /LEGACY_UNFENCED/);
  });
  await test('lease', 'claim failure and unknown effect retain reservation', () => {
    const l = leaseFixture(); l.acquire();
    assert.throws(() => l.adapter.perform({ identity: l.identity, action: 'deploy', effect: () => { throw new Error('CRASH'); } }), /CRASH/);
    assert.equal(Object.keys(l.f.t.in_flight).length, 1); assert.equal(l.f.t.production_lease.status, 'ACTIVE');
    assert.equal(l.f.t.state, 'QUARANTINED');
    assert.throws(() => l.adapter.perform({ identity: l.identity, action: 'deploy', effect: () => assert.fail('blocked') }), /STALE_EPOCH_OR_OWNER/);
    l.f.rejects(() => l.f.send('LEASE_RECORD', { lease_id: l.identity.lease_id, status: 'RELEASED', receipt_ref: l.f.scope }), /LEASE_IDENTITY_MISMATCH/);
  });
  await test('lease', 'finalize verifies receipt tuple and cannot reopen a terminal lease', () => {
    const l = leaseFixture(); l.acquire(); let effects = 0;
    assert.throws(() => l.adapter.perform({ identity: l.identity, action: 'finalize', effect: () => { effects++; return { confirmed: true, receipt: {} }; } }), /POSTDEPLOY_FENCE_RECEIPT_INVALID/);
    assert.equal(effects, 0); assert.ok(l.f.t.production_lease); assert.equal(Object.keys(l.f.t.in_flight).length, 0);
  });
  await test('lease', 'same action operation ID cannot invoke external effect twice', () => {
    const l = leaseFixture(); l.acquire(); const operation_id = randomUUID(); let effects = 0;
    const action = { identity: l.identity, action: 'deploy', operation_id, effect: () => { effects++; return { confirmed: true }; } };
    l.adapter.perform(action);
    assert.throws(() => l.adapter.perform(action), /LEASE_OPERATION_REPLAY/); assert.equal(effects, 1);
  });
  await test('lease', 'finalize receipt, released lease and durable pointer close in order', () => {
    const l = leaseFixture(); l.acquire();
    const file = (name, value) => { fs.writeFileSync(path.join(l.isolated, name), value); return digest(value); };
    const webHash = file('app.js', 'web'); const nativeHash = file('map-server.exe', 'native');
    const files = [{ path: 'app.js', sha256: webHash }]; const manifestHash = file('manifest.json', JSON.stringify({ files }));
    const receipt = { deploy_id: 'isolated', deployed_at: now, owner_task_id: l.identity.TASK_ID, owner: l.identity.owner,
      lease_id: l.identity.lease_id, baton_epoch: l.identity.baton_epoch, canonical_product_checkpoint: 'a'.repeat(40),
      web_git_sha: 'a'.repeat(40), native_git_sha: 'b'.repeat(40), github_remote: 'https://github.com/example/test.git', github_ref: 'refs/heads/fixture',
      web_build_manifest: 'manifest.json', web_build_manifest_sha256: manifestHash, native_build_sha256: nativeHash,
      native_artifact_path: 'map-server.exe', runtime_pids: [1, 2, 3, 4], openkore_runtime_count: 0,
      live_acceptance_results: { pass: true }, rollback_artifact: 'fixture', files };
    // All values are isolated receipt fixtures, never live/runtime acceptance evidence.
    let calls = 0;
    const operation = { identity: l.identity, action: 'finalize', operation_id: randomUUID(), receipt, effect: () => {
      calls++; fs.unlinkSync(path.join(l.isolated, 'production-deployment-lease/lease.json'));
      fs.rmdirSync(path.join(l.isolated, 'production-deployment-lease')); return { confirmed: true, receipt };
    } };
    l.adapter.perform(operation); assert.equal(l.f.t.production_lease, null); assert.equal(Object.keys(l.f.t.in_flight).length, 0);
    assert.throws(() => l.adapter.perform(operation), /LEASE_MODE_MISMATCH/); assert.equal(calls, 1);
    l.f.final(); l.f.accept(); assert.throws(l.acquire, /STALE_EPOCH_OR_OWNER/);
  });
  await test('lease', 'directory claim is exclusive and does not displace owner', () => {
    const p = path.join(root(), 'lease'); claimDeploymentLease(p, { owner: 'first' });
    assert.throws(() => claimDeploymentLease(p, { owner: 'second' }), /EEXIST/); assert.equal(JSON.parse(fs.readFileSync(path.join(p, 'lease.json'))).owner, 'first');
  });
  await test('lease', 'production path and reparse fixture rejected', () => {
    assert.throws(() => assertIsolatedRoot('C:\\Users\\Administrator\\ghost-island-production\\ro-stack'), /ISOLATED_ROOT_REQUIRED/);
    const parent = root(); const linked = path.join(parent, 'baton-fixture-link'); fs.symlinkSync(root(), linked, 'junction');
    assert.throws(() => assertIsolatedRoot(linked), /REPARSE_PATH_FORBIDDEN/);
  });

  await test('disk', 'Windows flushed snapshot readback, duplicate retry and new process restart', () => {
    const p = root(); const f = new Fixture(); isolatedStore(p, f.packet('INITIALIZE'));
    const request = f.build('CREATE', { WORKLINE_ID: 'B', current_phase: 'BUILD', scope_ref: f.scope });
    const packet = f.packet('MUTATE', { request }); const result = isolatedStore(p, packet);
    assert.equal(result.changed, true); assert.equal(result.runtime_activated, false);
    const readback = isolatedStore(p, f.packet('READ')); assert.equal(readback.result.state.tasks.TASK.owner, 'PC');
    assert.equal(isolatedStore(p, packet).changed, false);
    assert.equal(fs.existsSync(path.join(p, 'ledger.lock')), true);
    assert.equal(readback.power_loss_durability, 'DURABILITY_UNPROVEN');
  });
  await test('disk', 'malformed ledger, missing ledger and second registration fail closed', () => {
    const p = root(); const f = new Fixture(); isolatedStore(p, f.packet('INITIALIZE'));
    assert.throws(() => isolatedStore(p, f.packet('INITIALIZE')), /LEDGER_ALREADY_REGISTERED/);
    fs.writeFileSync(path.join(p, 'state.json'), '{partial'); assert.throws(() => isolatedStore(p, f.packet('READ')), /LEDGER_CORRUPT/);
    fs.unlinkSync(path.join(p, 'state.json')); assert.throws(() => isolatedStore(p, f.packet('READ')), /LEDGER_MISSING/);
    assert.throws(() => isolatedStore(p, f.packet('INITIALIZE')), /LEDGER_ALREADY_REGISTERED/);
  });
  await test('disk', 'handoff, PASS, return and ACK persist across separate process calls', () => {
    const p = root(); const f = new Fixture(); isolatedStore(p, f.packet('INITIALIZE'));
    const apply = f.apply.bind(f);
    f.apply = (request, principal = pc, time = now) => {
      const disk = isolatedStore(p, f.packet('MUTATE', { request, principal, now: time })).result;
      const memory = apply(request, principal, time); assert.deepEqual(disk, memory); return disk;
    };
    f.create(); f.gate(); f.transfer(); f.final(); f.accept();
    assert.deepEqual(isolatedStore(p, f.packet('READ')).result.state, f.s);
    assert.equal(f.t.owner, null); assert.equal(f.t.completed_gates.length, 1);
    // Retrying a blob must never mask corruption or a missing committed evidence file.
    const file = path.join(p, 'evidence', f.scope + '.blob'); fs.writeFileSync(file, 'corrupt');
    assert.throws(() => isolatedStore(p, f.packet('READ')), /EVIDENCE_UNAVAILABLE/);
    fs.unlinkSync(file); assert.throws(() => isolatedStore(p, f.packet('READ')), /EVIDENCE_UNAVAILABLE/);
  });
  await test('locking', 'two actual processes using one revision produce one commit', async () => {
    const p = root(); const f = new Fixture(); isolatedStore(p, f.packet('INITIALIZE'));
    const create = f.build('CREATE', { WORKLINE_ID: 'B', current_phase: 'BUILD', scope_ref: f.scope });
    isolatedStore(p, f.packet('MUTATE', { request: create })); f.apply(create);
    const helper = fileURLToPath(new URL('../baton-ledger-store.ps1', import.meta.url));
    const run = request => new Promise((resolve, reject) => {
      const child = spawn('pwsh', ['-NoProfile', '-NonInteractive', '-File', helper, '-Root', p, '-NodePath', process.execPath], { windowsHide: true });
      let output = ''; child.stdout.on('data', b => { output += b; }); child.on('error', reject);
      child.on('exit', () => { try { resolve(JSON.parse(output)); } catch (e) { reject(e); } });
      child.stdin.end(JSON.stringify(f.packet('MUTATE', { request })));
    });
    const results = await Promise.all([run(f.build('WAIT', { reason: 'one' })), run(f.build('WAIT', { reason: 'two' }))]);
    assert.equal(results.filter(r => r.ok).length, 1);
    assert.match(results.find(r => !r.ok).error, /LEDGER_LOCK_BUSY|CAS_CONFLICT/);
    assert.equal(isolatedStore(p, f.packet('READ')).result.state.tasks.TASK.revision, 2);
  });
  for (const fault of ['partial-write', 'before-replace', 'flush-failure', 'after-replace', 'after-commit']) {
    await test('crash', `${fault} preserves complete old/new snapshot and rejects uncertainty`, () => {
      const p = root(); const f = new Fixture(); isolatedStore(p, f.packet('INITIALIZE'));
      const request = f.build('CREATE', { WORKLINE_ID: 'B', current_phase: 'BUILD', scope_ref: f.scope });
      const packet = f.packet('MUTATE', { request, fault });
      assert.throws(() => isolatedStore(p, packet), /INJECTED_|STORE_PROCESS_FAILED/);
      const actual = JSON.parse(fs.readFileSync(path.join(p, 'state.json'), 'utf8'));
      assert.ok([0, 1].includes(actual.ledger_revision));
      if (fault !== 'after-commit') assert.throws(() => isolatedStore(p, f.packet('READ')), /COMMIT_OUTCOME_UNKNOWN/);
      else {
        const readback = isolatedStore(p, f.packet('READ')); assert.equal(readback.result.state.ledger_revision, fault === 'after-commit' ? 1 : 0);
        if (fault === 'after-commit') { delete packet.fault; assert.equal(isolatedStore(p, packet).result.replay, true); }
      }
    });
  }
  await test('locking', 'actual competing Windows process and holder death release handle, not identity', async () => {
    const p = root(); const f = new Fixture(); isolatedStore(p, f.packet('INITIALIZE'));
    const script = fileURLToPath(new URL('../baton-ledger-store.ps1', import.meta.url));
    const child = spawn('pwsh', ['-NoProfile', '-NonInteractive', '-File', script, '-Root', p, '-NodePath', process.execPath], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.stdin.end(JSON.stringify(f.packet('READ', { lock_signal: true, hold_lock_ms: 10000 })));
    const until = Date.now() + 10000;
    while (!fs.existsSync(path.join(p, 'lock-held.signal')) && Date.now() < until) await new Promise(r => setTimeout(r, 30));
    try {
      assert.ok(fs.existsSync(path.join(p, 'lock-held.signal')));
      assert.throws(() => isolatedStore(p, f.packet('READ')), /LEDGER_LOCK_BUSY/);
    } finally { child.kill(); await exited; }
    assert.equal(isolatedStore(p, f.packet('READ')).result.state.ledger_revision, 0);
    assert.equal(fs.existsSync(path.join(p, 'ledger.lock')), true);
  });
  process.stdout.write(JSON.stringify({ BATON_TESTS: count, groups, PRODUCTION_TOUCHED: false, REAL_LEASE_USED: false,
    RUNTIME_ACTIVATED: false, POWER_LOSS_DURABILITY: 'DURABILITY_UNPROVEN' }) + '\n');
} finally {
  // Only exact mkdtemp roots created above may be recursively removed; never follow junctions.
  for (const p of roots) {
    assertIsolatedRoot(p);
    fs.rmSync(p, { recursive: true, force: true });
  }
}
