// Hypothesis-style stateful testing for AUTO_FARM: seeded legal action
// sequences, invariants after every step, deterministic replay and a bounded
// delta-debugging minimizer. Executors are pluggable (live or simulated).

export function mulberry32(seed) {
  let state = Number(seed) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

// Abstract model used only to decide legal preconditions and expected mode.
export const ACTIONS = Object.freeze({
  START: { when: (model) => model.mode === 'PERSISTENT_IDLE', next: (model) => ({ ...model, mode: 'AUTO_FARM' }) },
  STOP: { when: (model) => model.mode === 'AUTO_FARM', next: (model) => ({ ...model, mode: 'PERSISTENT_IDLE' }) },
  START_AGAIN: { when: (model) => model.mode === 'AUTO_FARM', next: (model) => model },
  STOP_WHEN_IDLE: { when: (model) => model.mode === 'PERSISTENT_IDLE', next: (model) => model },
  WAIT: { when: () => true, next: (model) => model },
  REFRESH_WEB: { when: () => true, next: (model) => model },
  RECONNECT: { when: () => true, next: (model) => model },
  CHANGE_FARM_MAP: { when: (model) => model.mode === 'PERSISTENT_IDLE', next: (model) => ({ ...model, mode: 'AUTO_FARM' }), fixture: 'relocation' },
  LOW_SUPPLY: { when: (model) => model.mode === 'AUTO_FARM', next: (model) => model, fixture: 'supply' },
  SUPPLY_FAILURE: { when: (model) => model.mode === 'AUTO_FARM', next: (model) => model, fixture: 'supply-failure' },
  DEATH: { when: (model) => model.mode === 'AUTO_FARM', next: (model) => model, fixture: 'death' },
  SERVICE_INTERRUPTION: { when: (model) => model.mode === 'AUTO_FARM', next: (model) => model, fixture: 'service' },
  TARGET_LOST: { when: (model) => model.mode === 'AUTO_FARM', next: (model) => model, fixture: 'observe' },
  NO_PROGRESS: { when: (model) => model.mode === 'AUTO_FARM', next: (model) => model, fixture: 'observe' },
  RETURN: { when: (model) => model.mode === 'AUTO_FARM', next: (model) => model, fixture: 'observe' },
});

export function legalActions(model, supported) {
  return Object.keys(ACTIONS).filter((name) => supported.has(name) && ACTIONS[name].when(model));
}

export function generateSequence({ seed, steps, supported, initialMode = 'PERSISTENT_IDLE' }) {
  const random = mulberry32(seed);
  const pool = new Set(supported);
  let model = { mode: initialMode };
  const sequence = [];
  for (let index = 0; index < steps; index += 1) {
    const legal = legalActions(model, pool);
    if (!legal.length) break;
    const action = legal[Math.floor(random() * legal.length)];
    sequence.push(action);
    model = ACTIONS[action].next(model);
  }
  return sequence;
}

// A candidate is replayable only if every action is legal in order.
export function sequenceIsLegal(sequence, initialMode = 'PERSISTENT_IDLE') {
  let model = { mode: initialMode };
  for (const action of sequence) {
    if (!ACTIONS[action]?.when(model)) return false;
    model = ACTIONS[action].next(model);
  }
  return true;
}

export function expectedModes(sequence, initialMode = 'PERSISTENT_IDLE') {
  let model = { mode: initialMode };
  return sequence.map((action) => (model = ACTIONS[action].next(model)).mode);
}

// executor.reset() -> brings the character to the initial mode.
// executor.run(action, step) -> { ok, mode, invariants: [{id,status}], detail }.
export async function runSequence(sequence, executor, { initialMode = 'PERSISTENT_IDLE' } = {}) {
  await executor.reset?.(initialMode);
  const expected = expectedModes(sequence, initialMode);
  const steps = [];
  for (let index = 0; index < sequence.length; index += 1) {
    const outcome = await executor.run(sequence[index], index);
    const invariantFailures = (outcome.invariants ?? []).filter((entry) => entry.status === 'FAIL').map((entry) => entry.id);
    const modeOk = outcome.mode === undefined || outcome.mode === expected[index];
    steps.push({ index, action: sequence[index], expectedMode: expected[index], mode: outcome.mode ?? null,
      ok: Boolean(outcome.ok) && modeOk && invariantFailures.length === 0, invariantFailures, detail: outcome.detail ?? null });
    if (!steps.at(-1).ok)
      return { failed: true, failingIndex: index, failingAction: sequence[index], steps,
        signature: failureSignature(steps.at(-1)) };
  }
  return { failed: false, steps };
}

export function failureSignature(step) {
  if (!step) return null;
  if (step.invariantFailures?.length) return 'INVARIANT:' + [...step.invariantFailures].sort().join('+');
  if (step.mode !== step.expectedMode) return 'MODE:' + step.action + ':' + step.expectedMode + '!=' + step.mode;
  return 'ACTION:' + step.action;
}

// ddmin over legal subsequences. fails(candidate) must return the failure
// signature (or null when the candidate passes). Only the original signature
// counts as a reproduction.
export async function shrinkSequence(sequence, fails, { initialMode = 'PERSISTENT_IDLE', maxRuns = 60, isLegal = (candidate) => sequenceIsLegal(candidate, initialMode) } = {}) {
  const target = await fails(sequence);
  let runs = 1;
  if (!target) return { reproduced: false, runs, original: sequence, minimized: sequence };
  let current = [...sequence];
  let chunks = 2;
  while (current.length >= 2 && runs < maxRuns) {
    const size = Math.ceil(current.length / chunks);
    let reduced = false;
    for (let start = 0; start < current.length && runs < maxRuns; start += size) {
      const candidate = [...current.slice(0, start), ...current.slice(start + size)];
      if (!candidate.length || !isLegal(candidate)) continue;
      runs += 1;
      if (await fails(candidate) === target) {
        current = candidate;
        chunks = Math.max(chunks - 1, 2);
        reduced = true;
        break;
      }
    }
    if (!reduced) {
      if (size <= 1) break;
      chunks = Math.min(current.length, chunks * 2);
    }
  }
  // Truncate after the failing step: actions beyond it cannot matter.
  return { reproduced: true, signature: target, runs, original: sequence, minimized: current,
    originalLength: sequence.length, minimizedLength: current.length };
}

// Deterministic in-memory farm used to test the generator and minimizer. It
// is a test double of the tool, not a gameplay engine: it only tracks mode and
// optionally injects a known defect.
export function createSimulatedExecutor({ defect = null } = {}) {
  let mode = 'PERSISTENT_IDLE';
  let controllers = 1;
  let reconnectedWhileFarming = false;
  return {
    async reset(initialMode = 'PERSISTENT_IDLE') {
      mode = initialMode;
      controllers = 1;
      reconnectedWhileFarming = false;
    },
    async run(action) {
      if (action === 'START' && mode === 'PERSISTENT_IDLE') mode = 'AUTO_FARM';
      else if (action === 'CHANGE_FARM_MAP' && mode === 'PERSISTENT_IDLE') mode = 'AUTO_FARM';
      else if (action === 'STOP' && mode === 'AUTO_FARM') {
        mode = defect === 'STOP_AFTER_RECONNECT_IGNORED' && reconnectedWhileFarming ? 'AUTO_FARM' : 'PERSISTENT_IDLE';
      } else if (action === 'RECONNECT') {
        if (mode === 'AUTO_FARM') reconnectedWhileFarming = true;
        if (defect === 'DUPLICATE_CONTROLLER_ON_RECONNECT' && mode === 'AUTO_FARM') controllers += 1;
      }
      return {
        ok: true,
        mode,
        invariants: [{ id: 'CONTROLLER_COUNT', status: controllers <= 1 ? 'PASS' : 'FAIL' }],
      };
    },
  };
}
