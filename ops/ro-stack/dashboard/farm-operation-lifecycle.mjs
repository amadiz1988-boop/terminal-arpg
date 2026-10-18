import { AsyncLocalStorage } from 'node:async_hooks';

// A local cancellation fence, not a gameplay state machine. All authority and
// commands remain in the existing Dashboard coordinator and Native executor.
export function createFarmOperationLifecycle({ clock = Date.now, pendingStartTtlMs = 150_000 } = {}) {
  const context = new AsyncLocalStorage();
  const generations = new Map();
  const tails = new Map();
  const stopped = new Set();
  const activations = new Map();
  // charId -> { commandId, at }: a start_farm that was accepted (about to be INSERTed or stored) and has no terminal result yet.
  // One entry per character at most; it ends on the command's terminal push, on a stop that waited for it, or after the TTL.
  const pendingStarts = new Map();
  const supersededWaiters = new Map();
  const generation = (id) => generations.get(id) ?? 0;
  const cancelled = () => Object.assign(new Error('farm_intent_cancelled'), { status: 409 });
  const wakeSuperseded = (id) => {
    const waiters = supersededWaiters.get(id);
    if (waiters) for (const wake of [...waiters]) wake();
  };
  function assertCurrent() {
    const token = context.getStore();
    if (token && token.generation !== generation(token.id)) throw cancelled();
  }
  function run(id, work, { explicit = false, allowStopped = false } = {}) {
    id = Number(id);
    const current = context.getStore();
    if (current?.id === id) {
      assertCurrent();
      return work();
    }
    const token = { id, generation: generation(id) };
    const prior = tails.get(id) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(() => context.run(token, async () => {
      assertCurrent();
      if (stopped.has(id) && !explicit && !allowStopped) return;
      if (explicit) stopped.delete(id);
      return work();
    }));
    tails.set(id, next);
    return next.finally(() => { if (tails.get(id) === next) tails.delete(id); });
  }
  function cancel(id, work) {
    id = Number(id);
    generations.set(id, generation(id) + 1);
    stopped.add(id);
    wakeSuperseded(id);
    // Invalidate immediately, then drain writes already issued before clearing
    // durable state. An older callback cannot recreate the cleared marker.
    return run(id, work, { allowStopped: true });
  }
  return { run, cancel, assertCurrent,
    recordActivation: (id, commandId) => {
      activations.set(Number(id), commandId);
      pendingStarts.set(Number(id), { commandId, at: clock() });
    },
    activation: (id) => activations.get(Number(id)),
    // The start command reached a terminal state (or a stop waited for it). A different command's end changes nothing.
    settleActivation(id, commandId) {
      if (pendingStarts.get(Number(id))?.commandId === commandId) pendingStarts.delete(Number(id));
    },
    // Memory-only: is a start accepted for this character and not yet settled? Past the TTL it stops counting here (the entry stays,
    // one per character, so startSnapshot still knows no terminal result was ever seen).
    pendingStart(id) {
      const entry = pendingStarts.get(Number(id));
      return !!entry && clock() - entry.at < pendingStartTtlMs;
    },
    // W2 fix20: what a stop sees at the moment it comes in, taken before the cancel fence. `commandId` is the last start accepted
    // for the character; `unsettled` says it had no terminal result yet (no TTL: only a terminal push or a stop that waited for it
    // ends it). A start already settled here is history: a stop need not wait for it, and its CONFIRMED is not a contradiction.
    startSnapshot(id) {
      const commandId = activations.get(Number(id)) ?? null;
      return { commandId, unsettled: commandId !== null && pendingStarts.get(Number(id))?.commandId === commandId };
    },
    // True while `snapshot` still describes the character's last start AND that start had settled before the stop came in.
    settledBefore(id, snapshot) {
      return snapshot.commandId !== null && !snapshot.unsettled && activations.get(Number(id)) === snapshot.commandId;
    },
    // Another operation (a start still being admitted, a supply resume, an earlier stop) is queued or running for this character.
    busy: (id) => tails.has(Number(id)),
    replaceCurrent() {
      assertCurrent();
      const token = context.getStore();
      generations.set(token.id, token.generation + 1);
      token.generation++;
      wakeSuperseded(token.id);
    },
    // Wake `wake` once the current operation is superseded (newer press / cancel) so a wait can end early.
    onSuperseded(wake) {
      const token = context.getStore();
      if (!token) return () => {};
      if (token.generation !== generation(token.id)) { wake(); return () => {}; }
      const waiters = supersededWaiters.get(token.id) ?? new Set();
      supersededWaiters.set(token.id, waiters); waiters.add(wake);
      return () => { waiters.delete(wake); if (!waiters.size && supersededWaiters.get(token.id) === waiters) supersededWaiters.delete(token.id); };
    },
    owns: (id) => context.getStore()?.id === Number(id) };
}
