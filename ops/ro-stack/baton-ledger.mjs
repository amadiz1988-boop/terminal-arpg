// Phase 2A control-plane reducer. No runtime registration, scheduler or deployment activation.
import { createHash } from 'node:crypto';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const canonical = value => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
const hashObject = value => digest(canonical(value));
const fail = code => { throw new Error(code); };
const requireThat = (ok, code) => { if (!ok) fail(code); };
const integer = x => Number.isSafeInteger(x) && x >= 0;
const identifier = x => typeof x === 'string' && /^[A-Za-z0-9_-]+$/.test(x) && !['__proto__', 'constructor', 'prototype'].includes(x);
const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
const sha256 = x => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x);
const sha1 = x => typeof x === 'string' && /^[0-9a-f]{40}$/.test(x);
const terminal = t => ['CLOSED', 'SUPERSEDED'].includes(t.state);
const bump = n => { requireThat(integer(n) && n < Number.MAX_SAFE_INTEGER, 'COUNTER_OVERFLOW'); return n + 1; };
const empty = value => Object.keys(value).length === 0;
const requirePC = (p, s) => requireThat(p.actor_id === s.authority_id && p.role === 'PC', 'PC_AUTHORITY_REQUIRED');
const held = t => requireThat(t.state === 'ACTIVE' && t.baton_state === 'HELD', 'ACTION_NOT_ADMITTED');
const quiescent = t => requireThat(empty(t.in_flight) && t.production_lease === null, 'TASK_NOT_QUIESCENT');
const stamp = now => { requireThat(typeof now === 'string' && new Date(now).toISOString() === now, 'INVALID_CLOCK'); return now; };

export function sealLedger(state) {
  const copy = structuredClone(state);
  delete copy.snapshot_hash;
  return { ...copy, snapshot_hash: hashObject(copy) };
}

export function newLedger(authority_id) {
  requireThat(identifier(authority_id), 'INVALID_AUTHORITY');
  return sealLedger({ schema_version: 1, authority_id, ledger_revision: 0, tasks: {}, outbox: {},
    operations: {}, handoff_ids: {}, return_ids: {}, lease_ids: {}, history: [] });
}

// Called on every locked read, before dedupe, and before persistence. Hashes detect corruption,
// not a malicious disk administrator; OS ACLs/authenticated transport remain activation gates.
export function validateLedger(s, readEvidence) {
  requireThat(s && s.schema_version === 1 && identifier(s.authority_id) && integer(s.ledger_revision), 'LEDGER_CORRUPT');
  requireThat(s.snapshot_hash === sealLedger(s).snapshot_hash, 'LEDGER_HASH_MISMATCH');
  for (const key of ['tasks', 'outbox', 'operations', 'handoff_ids', 'return_ids', 'lease_ids']) {
    requireThat(s[key] && typeof s[key] === 'object' && !Array.isArray(s[key]), 'LEDGER_CORRUPT');
  }
  requireThat(Array.isArray(s.history) && s.history.length === s.ledger_revision, 'LEDGER_HISTORY_CONFLICT');
  const evidence = ref => {
    requireThat(sha256(ref), 'INVALID_EVIDENCE_REF');
    const bytes = readEvidence(ref);
    requireThat(bytes != null && digest(bytes) === ref, 'EVIDENCE_UNAVAILABLE');
  };
  for (const [id, t] of Object.entries(s.tasks)) {
    requireThat(identifier(id) && t.TASK_ID === id && identifier(t.WORKLINE_ID) && integer(t.revision) && integer(t.baton_epoch), 'TASK_CORRUPT');
    requireThat(['ACTIVE', 'WAITING', 'QUARANTINED', 'RETURN_PENDING', 'CLOSED', 'SUPERSEDED'].includes(t.state), 'STATE_INVALID');
    const allowedBaton = terminal(t) ? ['RETIRED'] : t.state === 'RETURN_PENDING' ? ['RETURN_PENDING']
      : t.state === 'QUARANTINED' ? ['HELD', 'OFFERED', 'ACKED', 'RETURN_PENDING'] : ['HELD', 'OFFERED', 'ACKED'];
    requireThat(allowedBaton.includes(t.baton_state), 'STATE_COMBINATION_INVALID');
    requireThat(['NONE', 'OFFERED', 'ACKED', 'COMMITTED', 'CANCELLED'].includes(t.handoff_status)
      && ['NONE', 'RECEIVED'].includes(t.PROJECT_CONTROL_ACK)
      && [null, 'PROGRESS', 'DECISION_REQUEST', 'HANDOFF_OFFER', 'FINAL_RETURN'].includes(t.REPORT_TYPE)
      && typeof t.CONTINUE_WORK_AFTER_REPORT === 'boolean', 'ENUM_INVALID');
    requireThat(terminal(t) ? t.owner === null && identifier(t.last_owner) && t.terminal?.ended_epoch === t.baton_epoch
      : identifier(t.owner) && t.terminal === null, 'OWNER_CONFLICT');
    requireThat(Array.isArray(t.epoch_history) && t.epoch_history.length === t.baton_epoch, 'EPOCH_HISTORY_CONFLICT');
    t.epoch_history.forEach((e, n) => requireThat(e.baton_epoch === n && identifier(e.owner) && e.commit_receipt
      && s.operations[e.commit_receipt]?.to_epoch === n + 1 && s.operations[e.commit_receipt]?.from_owner === e.owner, 'EPOCH_HISTORY_CONFLICT'));
    const committedOwner = t.baton_epoch === 0 ? s.authority_id : s.operations[t.epoch_history.at(-1).commit_receipt]?.to_owner;
    requireThat((terminal(t) ? t.last_owner : t.owner) === committedOwner, 'OWNER_HISTORY_CONFLICT');
    if (terminal(t)) requireThat(empty(t.in_flight) && !t.production_lease && t.PROJECT_CONTROL_ACK === 'RECEIVED', 'TERMINAL_CONFLICT');
    evidence(t.scope_ref);
    requireThat(Array.isArray(t.completed_gates) && Array.isArray(t.gate_invalidations), 'GATES_CORRUPT');
    for (const g of t.completed_gates) {
      requireThat(g.result === 'PASS' && g.validity === 'VALID' && sha256(g.scope_hash) && sha1(g.source_sha), 'GATE_CORRUPT');
      evidence(g.evidence_ref);
    }
    for (const g of t.gate_invalidations) evidence(g.evidence_ref);
    for (const [hid, h] of Object.entries(t.handoffs)) {
      requireThat(uuid(hid) && s.handoff_ids[hid] === id && ['OFFERED', 'ACKED', 'COMMITTED', 'CANCELLED'].includes(h.status), 'HANDOFF_CORRUPT');
      evidence(h.offer_hash);
      if (h.quiescence_ref) evidence(h.quiescence_ref);
      for (const ref of h.evidence_refs) evidence(ref);
      if (h.receiver_ack) evidence(h.receiver_ack.body_ref);
      if (h.status === 'COMMITTED') requireThat(s.operations[h.commit_receipt]?.HANDOFF_ID === hid, 'HANDOFF_RECEIPT_MISSING');
    }
    if (['OFFERED', 'ACKED'].includes(t.baton_state)) requireThat(t.handoffs[t.HANDOFF_ID]?.status === t.baton_state, 'HANDOFF_POINTER_CONFLICT');
    for (const [rid, r] of Object.entries(t.returns)) {
      requireThat(uuid(rid) && s.return_ids[rid] === id && ['PENDING', 'ACKED', 'REJECTED'].includes(r.status), 'RETURN_CORRUPT');
      evidence(r.body_ref);
      requireThat(r.body_hash === r.body_ref, 'RETURN_HASH_CONFLICT');
      if (r.pc_ack) requireThat(s.operations[r.pc_ack]?.RETURN_ID === rid, 'ACK_RECEIPT_MISSING');
    }
    if (t.baton_state === 'RETURN_PENDING') requireThat(t.returns[t.RETURN_ID]?.status === 'PENDING', 'RETURN_POINTER_CONFLICT');
    if (t.PROJECT_CONTROL_ACK === 'RECEIVED') requireThat(t.returns[t.RETURN_ID]?.pc_ack, 'ACK_POINTER_CONFLICT');
    if (t.production_lease) {
      const l = t.production_lease;
      requireThat(uuid(l.lease_id) && s.lease_ids[l.lease_id] === id && l.TASK_ID === id && l.baton_epoch === t.baton_epoch
        && l.owner === t.owner && ['RESERVED', 'ACTIVE', 'RECONCILIATION_REQUIRED'].includes(l.status), 'LEASE_CONFLICT');
      evidence(l.authorization_ref);
      if (l.receipt_ref) evidence(l.receipt_ref);
    }
    for (const r of Object.values(t.in_flight)) {
      requireThat(r.owner === t.owner && r.baton_epoch === t.baton_epoch, 'RESERVATION_CONFLICT');
      evidence(r.body_ref);
    }
    if (t.decision) {
      requireThat(['PENDING', 'RESOLVED'].includes(t.decision.status), 'ENUM_INVALID');
      evidence(t.decision.body_ref); if (t.decision.answer_ref) evidence(t.decision.answer_ref);
    }
    for (const ref of t.evidence_refs) evidence(ref);
  }
  for (const [id, receipt] of Object.entries(s.operations)) {
    requireThat(uuid(id) && receipt.operation_id === id && s.tasks[receipt.TASK_ID] && sha256(receipt.request_hash), 'RECEIPT_CORRUPT');
    evidence(receipt.body_hash);
  }
  for (const [id, taskID] of Object.entries(s.handoff_ids)) requireThat(s.tasks[taskID]?.handoffs[id], 'HANDOFF_INDEX_CONFLICT');
  for (const [id, taskID] of Object.entries(s.return_ids)) requireThat(s.tasks[taskID]?.returns[id], 'RETURN_INDEX_CONFLICT');
  for (const entry of Object.values(s.outbox)) {
    requireThat(s.tasks[entry.TASK_ID] && integer(entry.attempts) && entry.attempts <= 4
      && ['PENDING', 'SENDING', 'DELIVERED', 'QUARANTINED'].includes(entry.delivery_status), 'OUTBOX_CORRUPT');
    evidence(entry.body_ref);
  }
  return s;
}

export const gateManifest = t => hashObject({ current_phase: t.current_phase, scope_ref: t.scope_ref,
  completed_gates: t.completed_gates, gate_invalidations: t.gate_invalidations });

// principal is supplied by the trusted host channel, NEVER taken from request.actor_id.
// The only disk host shipped in Phase 2A is an explicitly isolated fixture host.
export function reduceBaton(snapshot, request, principal, readEvidence, now = new Date().toISOString()) {
  validateLedger(snapshot, readEvidence);
  stamp(now);
  requireThat(principal && identifier(principal.actor_id) && ['PC', 'WORKER'].includes(principal.role), 'AUTHENTICATED_CHANNEL_REQUIRED');
  if (principal.role === 'PC') requirePC(principal, snapshot);
  else requireThat(principal.actor_id !== snapshot.authority_id, 'ACTOR_ROLE_CONFLICT');
  requireThat(request.actor_id === principal.actor_id, 'ACTOR_CHANNEL_MISMATCH');
  requireThat(identifier(request.TASK_ID) && uuid(request.operation_id) && sha256(request.body_hash), 'REQUEST_INVALID');
  const bytes = readEvidence(request.body_hash);
  requireThat(bytes != null && digest(bytes) === request.body_hash, 'BODY_HASH_MISMATCH');
  let body;
  try { body = JSON.parse(Buffer.from(bytes).toString('utf8')); } catch { fail('BODY_INVALID'); }
  requireThat(body && typeof body === 'object' && !Array.isArray(body), 'BODY_INVALID');
  const requestHash = hashObject(request);
  const oldReceipt = snapshot.operations[request.operation_id];
  const replay = receipt => ({ state: snapshot, changed: false, result: { receipt, EXECUTION_AUTHORIZED: false, replay: true } });
  if (oldReceipt) {
    requireThat(oldReceipt.request_hash === requestHash, 'ID_BODY_CONFLICT');
    return replay(oldReceipt);
  }
  const s = structuredClone(snapshot);
  let t = s.tasks[request.TASK_ID];
  const pc = () => requirePC(principal, s);
  const owner = () => requireThat(principal.actor_id === t.owner, 'OWNER_REQUIRED');
  const ref = key => { requireThat(sha256(body[key]) && digest(readEvidence(body[key]) ?? '') === body[key], 'EVIDENCE_UNAVAILABLE'); return body[key]; };
  const event = request.kind;
  // Global ID checks precede state admission; successful replays can only read a receipt.
  for (const [field, index, records, hashField] of [
    ['HANDOFF_ID', 'handoff_ids', 'handoffs', 'offer_hash'], ['RETURN_ID', 'return_ids', 'returns', 'body_hash'],
  ]) {
    if (!body[field]) continue;
    requireThat(uuid(body[field]), 'ID_INVALID');
    const taskID = s[index][body[field]];
    requireThat(!taskID || taskID === request.TASK_ID, 'CROSS_TASK_ID_REUSE');
    const existing = t?.[records][body[field]];
    if (existing && ((event === 'OFFER' && field === 'HANDOFF_ID') || (['FINAL_RETURN', 'RECOVERY_RETURN'].includes(event) && field === 'RETURN_ID'))) {
      requireThat(existing[hashField] === request.body_hash, 'ID_BODY_CONFLICT');
      requireThat(principal.actor_id === existing.owner || principal.actor_id === existing.from_owner || principal.actor_id === s.authority_id, 'OWNER_REQUIRED');
      return replay(s.operations[existing.operation_id]);
    }
    if (existing?.commit_receipt && event === 'TRANSFER_COMMIT') { pc(); return replay(s.operations[existing.commit_receipt]); }
    if (existing?.pc_ack && event === 'PC_ACK') {
      pc();
      requireThat(existing.ack_body_hash === request.body_hash, 'ID_BODY_CONFLICT');
      return replay(s.operations[existing.pc_ack]);
    }
  }
  const before = t ? { epoch: t.baton_epoch, owner: t.owner } : { epoch: null, owner: null };
  if (event === 'CREATE') {
    pc();
    requireThat(!t && request.expected_epoch === null && request.expected_owner === null && request.expected_revision === null, 'CREATE_CAS_CONFLICT');
    requireThat(identifier(body.WORKLINE_ID) && typeof body.current_phase === 'string' && body.current_phase.length > 0, 'TASK_IDENTITY_REQUIRED');
    t = s.tasks[request.TASK_ID] = { TASK_ID: request.TASK_ID, WORKLINE_ID: body.WORKLINE_ID, revision: 0, baton_epoch: 0,
      state: 'ACTIVE', baton_state: 'HELD', owner: s.authority_id, last_owner: null, current_phase: body.current_phase,
      scope_ref: ref('scope_ref'), epoch_history: [], HANDOFF_ID: null, handoff_status: 'NONE', handoffs: {},
      RETURN_ID: null, return_body_hash: null, returns: {}, PROJECT_CONTROL_ACK: 'NONE', REPORT_TYPE: null,
      CONTINUE_WORK_AFTER_REPORT: true, completed_gates: [], gate_invalidations: [], decision: null, production_lease: null,
      operations: {}, in_flight: {}, outbox_keys: [], wait_reason: null, resume_state: null, terminal: null, evidence_refs: [] };
  } else {
    requireThat(t, 'TASK_MISSING');
    requireThat(t.baton_epoch === request.expected_epoch && t.owner === request.expected_owner, 'STALE_EPOCH_OR_OWNER');
    requireThat(t.revision === request.expected_revision, 'CAS_CONFLICT');
    // Outbox delivery never changes terminal task state/revision; all other new operations stop.
    requireThat(!terminal(t) || event.startsWith('OUTBOX_'), 'TASK_RETIRED');
  }
  const receipt = { operation_id: request.operation_id, request_hash: requestHash, body_hash: request.body_hash,
    TASK_ID: t.TASK_ID, kind: event, actor_id: principal.actor_id, from_epoch: before.epoch, from_owner: before.owner,
    to_epoch: t.baton_epoch, to_owner: t.owner, committed_at: now, result: 'COMMITTED' };
  const notify = (key, kind, bodyRef = request.body_hash) => {
    requireThat(!s.outbox[key], 'OUTBOX_KEY_CONFLICT');
    s.outbox[key] = { operation_id: request.operation_id, TASK_ID: t.TASK_ID, kind, body_ref: bodyRef, body_hash: bodyRef,
      attempts: 0, next_attempt_at: now, last_error: null, delivery_status: 'PENDING', ack_ref: null, dispatch_consumed: false };
    t.outbox_keys.push(key);
    return key;
  };
  const quarantine = reason => {
    if (t.state !== 'QUARANTINED') { t.resume_state = { state: t.state, wait_reason: t.wait_reason, resume_state: t.resume_state }; t.state = 'QUARANTINED'; }
    t.wait_reason = reason;
  };
  switch (event) {
    case 'CREATE': break;
    case 'OFFER': {
      pc(); held(t);
      requireThat(uuid(body.HANDOFF_ID) && identifier(body.to_owner) && body.to_owner !== t.owner && body.scope_ref === t.scope_ref, 'OFFER_INVALID');
      requireThat(body.manifest_hash === gateManifest(t), 'MANIFEST_CHANGED');
      requireThat(Array.isArray(body.evidence_refs), 'EVIDENCE_REQUIRED');
      body.evidence_refs.forEach(x => requireThat(sha256(x) && digest(readEvidence(x) ?? '') === x, 'EVIDENCE_UNAVAILABLE'));
      t.handoffs[body.HANDOFF_ID] = { from_owner: t.owner, to_owner: body.to_owner, expected_epoch: t.baton_epoch,
        offer_hash: request.body_hash, manifest_hash: body.manifest_hash, evidence_refs: body.evidence_refs,
        receiver_ack: null, quiescence_ref: null, commit_receipt: null, status: 'OFFERED', operation_id: request.operation_id };
      s.handoff_ids[body.HANDOFF_ID] = t.TASK_ID;
      t.HANDOFF_ID = body.HANDOFF_ID; t.handoff_status = 'OFFERED'; t.baton_state = 'OFFERED';
      t.REPORT_TYPE = 'HANDOFF_OFFER'; t.CONTINUE_WORK_AFTER_REPORT = false;
      notify(body.HANDOFF_ID + ':OFFER', 'OFFER'); break;
    }
    case 'RECEIVER_ACK': {
      const h = t.handoffs[body.HANDOFF_ID];
      requireThat(t.state === 'ACTIVE' && t.baton_state === 'OFFERED' && t.HANDOFF_ID === body.HANDOFF_ID && h?.status === 'OFFERED', 'HANDOFF_NOT_PENDING');
      requireThat(principal.actor_id === h.to_owner && body.offer_hash === h.offer_hash && h.manifest_hash === gateManifest(t), 'ACK_MISMATCH');
      h.receiver_ack = { actor_id: principal.actor_id, offer_hash: h.offer_hash, body_ref: request.body_hash, expected_epoch: t.baton_epoch };
      h.status = 'ACKED'; t.handoff_status = 'ACKED'; t.baton_state = 'ACKED'; break;
    }
    case 'TRANSFER_COMMIT': {
      pc(); quiescent(t);
      const h = t.handoffs[body.HANDOFF_ID];
      requireThat(t.state === 'ACTIVE' && t.baton_state === 'ACKED' && t.HANDOFF_ID === body.HANDOFF_ID && h?.status === 'ACKED', 'HANDOFF_NOT_ACKED');
      requireThat(h.manifest_hash === gateManifest(t) && h.receiver_ack?.offer_hash === h.offer_hash, 'MANIFEST_CHANGED');
      h.quiescence_ref = ref('quiescence_ref');
      const q = JSON.parse(Buffer.from(readEvidence(h.quiescence_ref)).toString('utf8'));
      requireThat(q.TASK_ID === t.TASK_ID && q.owner === t.owner && q.baton_epoch === t.baton_epoch && q.manifest_hash === gateManifest(t), 'QUIESCENCE_MISMATCH');
      t.epoch_history.push({ baton_epoch: t.baton_epoch, owner: t.owner, retired_at: now, commit_receipt: request.operation_id });
      t.last_owner = t.owner; t.owner = h.to_owner; t.baton_epoch = bump(t.baton_epoch); t.baton_state = 'HELD';
      h.status = 'COMMITTED'; h.commit_receipt = request.operation_id; t.handoff_status = 'COMMITTED';
      t.CONTINUE_WORK_AFTER_REPORT = true; receipt.HANDOFF_ID = body.HANDOFF_ID;
      notify(body.HANDOFF_ID + ':COMMIT', 'COMMIT'); break;
    }
    case 'CANCEL_OFFER': {
      pc();
      requireThat(t.state === 'ACTIVE' && ['OFFERED', 'ACKED'].includes(t.baton_state) && body.HANDOFF_ID === t.HANDOFF_ID && body.reason, 'CANCEL_INVALID');
      t.handoffs[t.HANDOFF_ID].status = 'CANCELLED'; t.handoffs[t.HANDOFF_ID].cancel_reason = body.reason;
      t.handoff_status = 'CANCELLED'; t.baton_state = 'HELD'; t.CONTINUE_WORK_AFTER_REPORT = true; break;
    }
    case 'RECORD_GATE':
      owner(); requireThat(t.state === 'ACTIVE' && ['HELD', 'OFFERED', 'ACKED'].includes(t.baton_state), 'GATE_STATE_INVALID');
      requireThat(identifier(body.gate_id) && body.result === 'PASS' && sha1(body.source_sha) && sha256(body.scope_hash)
        && typeof body.environment === 'string' && !t.completed_gates.some(g => g.gate_id === body.gate_id), 'GATE_INVALID');
      t.completed_gates.push({ gate_id: body.gate_id, result: 'PASS', source_sha: body.source_sha, scope_hash: body.scope_hash,
        environment: body.environment, evidence_ref: ref('evidence_ref'), verified_at: stamp(body.verified_at),
        validity: 'VALID', inherited_from_epoch: t.baton_epoch }); break;
    case 'INVALIDATE_GATE':
      pc(); requireThat(t.completed_gates.some(g => g.gate_id === body.gate_id) && body.reason, 'INVALIDATION_INVALID');
      t.gate_invalidations.push({ gate_id: body.gate_id, reason: body.reason, evidence_ref: ref('evidence_ref'), at: now }); break;
    case 'PROGRESS':
      owner(); requireThat(t.state === 'ACTIVE' && typeof body.current_phase === 'string' && typeof body.continue_work === 'boolean', 'PROGRESS_INVALID');
      t.current_phase = body.current_phase; t.REPORT_TYPE = 'PROGRESS'; t.CONTINUE_WORK_AFTER_REPORT = body.continue_work;
      t.evidence_refs.push(ref('evidence_ref')); break;
    case 'DECISION_REQUEST':
      owner(); held(t); requireThat(!t.decision || t.decision.status === 'RESOLVED', 'DECISION_PENDING');
      requireThat(uuid(body.request_id) && typeof body.continue_work === 'boolean' && Array.isArray(body.blocking_steps)
        && Array.isArray(body.continue_allowed_steps) && body.continue_work === (body.continue_allowed_steps.length > 0), 'DECISION_INVALID');
      t.decision = { ...body, body_hash: request.body_hash, body_ref: request.body_hash, status: 'PENDING', answer_ref: null };
      t.REPORT_TYPE = 'DECISION_REQUEST'; t.CONTINUE_WORK_AFTER_REPORT = body.continue_work;
      notify(body.request_id + ':DECISION', 'DECISION_REQUEST'); break;
    case 'DECISION_ANSWER':
      pc(); requireThat(t.decision?.status === 'PENDING' && t.decision.request_id === body.request_id && t.decision.body_hash === body.request_body_hash, 'DECISION_MISMATCH');
      t.decision.status = 'RESOLVED'; t.decision.answer_ref = ref('answer_ref'); t.CONTINUE_WORK_AFTER_REPORT = true; break;
    case 'WAIT':
      requireThat(principal.actor_id === t.owner || principal.actor_id === s.authority_id, 'OWNER_REQUIRED');
      requireThat(t.state === 'ACTIVE' && body.reason, 'WAIT_INVALID');
      t.resume_state = { state: t.state, wait_reason: t.wait_reason, resume_state: t.resume_state }; t.state = 'WAITING'; t.wait_reason = body.reason; break;
    case 'QUARANTINE':
      requireThat(principal.actor_id === t.owner || principal.actor_id === s.authority_id, 'OWNER_REQUIRED');
      requireThat(['ACTIVE', 'WAITING', 'RETURN_PENDING'].includes(t.state) && body.reason, 'QUARANTINE_INVALID'); quarantine(body.reason); break;
    case 'RESUME': {
      pc(); requireThat(['WAITING', 'QUARANTINED'].includes(t.state) && t.resume_state, 'RESUME_INVALID'); ref('evidence_ref');
      if (['OFFERED', 'ACKED'].includes(t.baton_state)) {
        const h = t.handoffs[t.HANDOFF_ID];
        const readiness = JSON.parse(Buffer.from(readEvidence(ref('readiness_ref'))).toString('utf8'));
        requireThat(readiness.offer_hash === h.offer_hash && readiness.manifest_hash === gateManifest(t)
          && readiness.to_owner === h.to_owner && readiness.baton_epoch === t.baton_epoch, 'HANDOFF_READINESS_REVALIDATION_REQUIRED');
      }
      const resume = t.resume_state; t.state = resume.state; t.wait_reason = resume.wait_reason; t.resume_state = resume.resume_state; break;
    }
    case 'RESERVE_ACTION':
      owner(); held(t); requireThat(t.CONTINUE_WORK_AFTER_REPORT && identifier(body.step), 'ACTION_NOT_ADMITTED');
      requireThat(!t.decision || t.decision.status === 'RESOLVED' || t.decision.continue_allowed_steps.includes(body.step), 'DECISION_BLOCKS_STEP');
      t.in_flight[request.operation_id] = { owner: t.owner, baton_epoch: t.baton_epoch, step: body.step, body_ref: request.body_hash }; break;
    case 'COMPLETE_ACTION':
      requireThat(principal.actor_id === t.owner || principal.actor_id === s.authority_id, 'OWNER_REQUIRED');
      requireThat(t.in_flight[body.reservation_id] && ['COMPLETED', 'ZERO_EFFECT'].includes(body.outcome), 'RESERVATION_REQUIRED');
      t.evidence_refs.push(ref('evidence_ref')); delete t.in_flight[body.reservation_id]; break;
    case 'FINAL_RETURN':
    case 'RECOVERY_RETURN': {
      quiescent(t);
      if (event === 'RECOVERY_RETURN') {
        pc(); requireThat(t.state === 'QUARANTINED' && ['HELD', 'OFFERED', 'ACKED'].includes(t.baton_state), 'RECOVERY_INVALID');
        t.evidence_refs.push(ref('recovery_ref'));
        const recovery = JSON.parse(Buffer.from(readEvidence(body.recovery_ref)).toString('utf8'));
        requireThat(recovery.TASK_ID === t.TASK_ID && recovery.owner === t.owner && recovery.baton_epoch === t.baton_epoch
          && recovery.scope_ref === t.scope_ref && recovery.actor_stopped === true && recovery.lease_reconciled === true, 'RECOVERY_PROOF_REQUIRED');
        if (['OFFERED', 'ACKED'].includes(t.baton_state)) { t.handoffs[t.HANDOFF_ID].status = 'CANCELLED'; t.handoffs[t.HANDOFF_ID].cancel_reason = 'RECOVERY_RETURN'; t.handoff_status = 'CANCELLED'; }
      } else { owner(); requireThat(['ACTIVE', 'WAITING'].includes(t.state) && t.baton_state === 'HELD', 'RETURN_NOT_ADMITTED'); }
      requireThat(uuid(body.RETURN_ID), 'RETURN_ID_REQUIRED');
      if (t.RETURN_ID) requireThat(t.returns[t.RETURN_ID].status === 'REJECTED' && body.supersedes_return_id === t.RETURN_ID, 'RETURN_SUPERSESSION_REQUIRED');
      t.evidence_refs.push(ref('evidence_ref'));
      t.returns[body.RETURN_ID] = { submitted_epoch: t.baton_epoch, owner: t.owner, body_ref: request.body_hash,
        body_hash: request.body_hash, status: 'PENDING', pc_ack: null, operation_id: request.operation_id,
        outbox_key: notify(body.RETURN_ID + ':RETURN', 'FINAL_RETURN') };
      s.return_ids[body.RETURN_ID] = t.TASK_ID; t.RETURN_ID = body.RETURN_ID; t.return_body_hash = request.body_hash;
      t.state = 'RETURN_PENDING'; t.baton_state = 'RETURN_PENDING'; t.PROJECT_CONTROL_ACK = 'NONE';
      t.REPORT_TYPE = 'FINAL_RETURN'; t.CONTINUE_WORK_AFTER_REPORT = false; break;
    }
    case 'PC_ACK': {
      pc(); quiescent(t);
      const r = t.returns[body.RETURN_ID];
      requireThat(['RETURN_PENDING', 'QUARANTINED'].includes(t.state) && t.baton_state === 'RETURN_PENDING' && r?.status === 'PENDING'
        && body.RETURN_ID === t.RETURN_ID && r.body_hash === body.return_body_hash, 'RETURN_ACK_MISMATCH');
      requireThat(['ACCEPT', 'REJECT', 'SUPERSEDE'].includes(body.disposition) && body.reason, 'ACK_DISPOSITION_INVALID');
      if (body.disposition === 'SUPERSEDE') requireThat(identifier(body.successor_task_id) && body.successor_task_id !== t.TASK_ID && !s.tasks[body.successor_task_id], 'SUCCESSOR_INVALID');
      r.pc_ack = request.operation_id; r.ack_body_hash = request.body_hash; r.status = body.disposition === 'REJECT' ? 'REJECTED' : 'ACKED';
      t.PROJECT_CONTROL_ACK = 'RECEIVED';
      receipt.RETURN_ID = body.RETURN_ID; receipt.return_body_hash = r.body_hash; receipt.disposition = body.disposition;
      receipt.downstream_dispatch_key = `${t.TASK_ID}:${body.RETURN_ID}:${body.disposition}`;
      notify(receipt.downstream_dispatch_key, 'PC_ACK');
      s.outbox[receipt.downstream_dispatch_key].target_task_id = body.successor_task_id || null;
      if (body.disposition === 'REJECT') {
        t.state = 'WAITING'; t.baton_state = 'HELD'; t.wait_reason = body.reason;
        t.resume_state = { state: 'ACTIVE', wait_reason: null, resume_state: null };
      } else {
        t.state = body.disposition === 'ACCEPT' ? 'CLOSED' : 'SUPERSEDED'; t.baton_state = 'RETIRED';
        t.last_owner = t.owner; t.owner = null;
        t.terminal = { kind: t.state, reason: body.reason, return_ack_ref: request.operation_id, ended_epoch: t.baton_epoch,
          closed_at: now, successor_task_id: body.successor_task_id || null };
      }
      break;
    }
    case 'LEASE_RESERVE':
      pc(); held(t); quiescent(t);
      requireThat(uuid(body.lease_id) && !s.lease_ids[body.lease_id] && sha1(body.candidate_sha) && body.scope && t.CONTINUE_WORK_AFTER_REPORT
        && (!t.decision || t.decision.status === 'RESOLVED'), 'LEASE_RESERVATION_INVALID');
      t.production_lease = { lease_id: body.lease_id, TASK_ID: t.TASK_ID, baton_epoch: t.baton_epoch, owner: t.owner,
        scope: body.scope, candidate_sha: body.candidate_sha, status: 'RESERVED', receipt_ref: null, authorization_ref: ref('authorization_ref') };
      s.lease_ids[body.lease_id] = t.TASK_ID; break;
    case 'LEASE_RECORD': {
      pc(); const l = t.production_lease;
      requireThat(l && l.lease_id === body.lease_id && empty(t.in_flight), 'LEASE_IDENTITY_MISMATCH');
      requireThat(['ACTIVE', 'RECONCILIATION_REQUIRED', 'RELEASED', 'ZERO_EFFECT'].includes(body.status), 'LEASE_STATUS_INVALID');
      t.evidence_refs.push(ref('receipt_ref'));
      if (body.status === 'ACTIVE') requireThat(l.status === 'RESERVED' && t.state === 'ACTIVE', 'LEASE_STATE_INVALID');
      if (body.status === 'ZERO_EFFECT') requireThat(l.status !== 'ACTIVE', 'LEASE_STATE_INVALID');
      if (['RELEASED', 'ZERO_EFFECT'].includes(body.status)) t.production_lease = null;
      else { l.status = body.status; l.receipt_ref = body.receipt_ref; } break;
    }
    case 'OUTBOX_ATTEMPT':
    case 'OUTBOX_RESULT':
    case 'OUTBOX_EXHAUSTED':
    case 'OUTBOX_CONSUMED': {
      pc(); const o = s.outbox[body.key]; requireThat(o?.TASK_ID === t.TASK_ID, 'OUTBOX_MISSING');
      if (event === 'OUTBOX_CONSUMED') {
        requireThat(o.kind === 'PC_ACK' && body.target_task_id === o.target_task_id && !o.dispatch_consumed, 'DISPATCH_CONFLICT');
        // This only records a reconciled consumption receipt; it never launches a worker.
        o.ack_ref = ref('ack_ref'); o.dispatch_consumed = true; break;
      }
      if (event === 'OUTBOX_EXHAUSTED') {
        requireThat(o.delivery_status === 'SENDING' && o.attempts === 4 && now >= o.next_attempt_at, 'RETRY_NOT_EXHAUSTED');
        o.delivery_status = 'QUARANTINED'; o.last_error = 'FINAL_ATTEMPT_OUTCOME_UNKNOWN';
        if (!terminal(t)) quarantine('NOTIFICATION_RETRY_EXHAUSTED');
        break;
      }
      if (event === 'OUTBOX_ATTEMPT') {
        requireThat(['PENDING', 'SENDING'].includes(o.delivery_status) && o.attempts < 4 && now >= o.next_attempt_at, 'RETRY_NOT_ADMITTED');
        o.attempts++; o.delivery_status = 'SENDING'; o.attempt_id = request.operation_id;
        o.next_attempt_at = new Date(Date.parse(now) + [10000, 30000, 60000, 60000][o.attempts - 1]).toISOString();
      } else {
        requireThat(o.delivery_status === 'SENDING' && body.attempt_id === o.attempt_id && typeof body.delivered === 'boolean', 'OUTBOX_ATTEMPT_MISMATCH');
        o.last_error = body.delivered ? null : String(body.error || 'DELIVERY_FAILED');
        o.delivery_status = body.delivered ? 'DELIVERED' : o.attempts === 4 ? 'QUARANTINED' : 'PENDING';
        if (body.delivered) o.ack_ref = ref('ack_ref');
        if (o.delivery_status === 'QUARANTINED' && !terminal(t)) quarantine('NOTIFICATION_RETRY_EXHAUSTED');
      }
      break;
    }
    default: fail('OPERATION_UNSUPPORTED');
  }
  const taskChanged = !event.startsWith('OUTBOX_') || snapshot.tasks[t.TASK_ID].state !== t.state;
  if (taskChanged) {
    t.revision = bump(t.revision);
    t.operations[request.operation_id] = request.operation_id;
  }
  receipt.to_epoch = t.baton_epoch; receipt.to_owner = t.owner; receipt.task_revision = t.revision;
  s.operations[request.operation_id] = receipt;
  s.ledger_revision = bump(s.ledger_revision);
  s.history.push({ ledger_revision: s.ledger_revision, operation_id: request.operation_id, TASK_ID: t.TASK_ID });
  const sealed = sealLedger(s);
  validateLedger(sealed, readEvidence);
  return { state: sealed, changed: true, result: { receipt, EXECUTION_AUTHORIZED: false, replay: false } };
}

// A reservation is required for the check/use interval. Read-only admission never grants execution.
export function assertLeaseFence(task, identity, lease, { acquiring = false, reservation_id } = {}) {
  requireThat(task && !terminal(task), 'TASK_RETIRED'); held(task);
  requireThat(identity.TASK_ID === task.TASK_ID && identity.baton_epoch === task.baton_epoch && identity.owner === task.owner, 'STALE_EPOCH_OR_OWNER');
  const intent = task.production_lease;
  requireThat(intent && intent.lease_id === identity.lease_id && intent.TASK_ID === identity.TASK_ID
    && intent.owner === identity.owner && intent.baton_epoch === identity.baton_epoch, 'LEASE_IDENTITY_MISMATCH');
  requireThat(task.in_flight[reservation_id]?.owner === identity.owner, 'RESERVATION_REQUIRED');
  if (acquiring) { requireThat(intent.status === 'RESERVED' && !lease, 'LEASE_REACQUIRE_BLOCKED'); return true; }
  requireThat(lease && uuid(lease.lease_id) && integer(lease.baton_epoch) && lease.owner, 'LEGACY_UNFENCED');
  requireThat(intent.status === 'ACTIVE' && lease.status === 'ACTIVE' && lease.owner_task_id === identity.TASK_ID
    && lease.lease_id === identity.lease_id && lease.baton_epoch === identity.baton_epoch && lease.owner === identity.owner
    && lease.web_deploy_git_sha === intent.candidate_sha && lease.target_scope === intent.scope, 'LEASE_IDENTITY_MISMATCH');
  return true;
}
