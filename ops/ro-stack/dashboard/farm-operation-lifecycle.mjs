import { AsyncLocalStorage } from 'node:async_hooks';

// A local cancellation fence, not a gameplay state machine. All authority and
// commands remain in the existing Dashboard coordinator and Native executor.
export function createFarmOperationLifecycle() {
  const context = new AsyncLocalStorage();
  const generations = new Map();
  const tails = new Map();
  const stopped = new Set();
  const activations = new Map();
  const generation = (id) => generations.get(id) ?? 0;
  const cancelled = () => Object.assign(new Error('farm_intent_cancelled'), { status: 409 });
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
    // Invalidate immediately, then drain writes already issued before clearing
    // durable state. An older callback cannot recreate the cleared marker.
    return run(id, work, { allowStopped: true });
  }
  return { run, cancel, assertCurrent,
    recordActivation: (id, commandId) => activations.set(Number(id), commandId),
    activation: (id) => activations.get(Number(id)),
    replaceCurrent() {
      assertCurrent();
      const token = context.getStore();
      generations.set(token.id, token.generation + 1);
      token.generation++;
    },
    owns: (id) => context.getStore()?.id === Number(id) };
}
