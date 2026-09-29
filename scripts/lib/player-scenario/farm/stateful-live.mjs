// Live executor for stateful AUTO_FARM sequences.
import { OUTCOME } from './command.mjs';
import { openObserver, submit } from './scenarios.mjs';
import { eventsAfterStop, attacksWhileDead } from './events.mjs';
import { probeOpenKoreProcesses } from './invariants.mjs';

export const LIVE_SUPPORTED = Object.freeze(['START', 'STOP', 'START_AGAIN', 'STOP_WHEN_IDLE', 'WAIT', 'REFRESH_WEB', 'RECONNECT']);

export function createLiveExecutor(ctx, result, { waitMs = 5_000, quietMs = 5_000 } = {}) {
  let observer = null;
  let run = 0;
  const rejected = (submitted) => !submitted.response.ok || submitted.terminal?.outcome === OUTCOME.REJECTED;
  const waitMode = (mode) => observer.until((o) => o.last?.runtimeMode === mode, ctx.timeouts.modeMs, mode);
  const pause = async (ms) => {
    const started = Date.now();
    while (Date.now() - started < ms) {
      await observer.poll();
      await new Promise((resolve) => setTimeout(resolve, observer.pollMs));
    }
  };
  return {
    get observer() { return observer; },
    async reset(initialMode = 'PERSISTENT_IDLE') {
      run += 1;
      observer ??= await openObserver(ctx);
      await observer.poll();
      if (observer.last?.runtimeMode === 'AUTO_FARM' && initialMode === 'PERSISTENT_IDLE') {
        const stop = await submit(ctx, result, 'S:run' + run + ':reset-stop', () => ctx.api.automation('stop'));
        if (stop.terminal?.success) await waitMode('PERSISTENT_IDLE');
      }
    },
    async run(action, index) {
      const key = 'S:run' + run + ':' + index + ':' + action;
      const mark = observer.lastIndex();
      let ok = true;
      let detail = null;
      if (action === 'START') {
        const submitted = await submit(ctx, result, key, () => ctx.api.automation('start'));
        ok = Boolean(submitted.terminal?.success) && (await waitMode('AUTO_FARM')).ok;
        detail = submitted.entry.outcome + ':' + (submitted.entry.reasonCode ?? '');
      } else if (action === 'STOP') {
        const submitted = await submit(ctx, result, key, () => ctx.api.automation('stop'));
        ok = Boolean(submitted.terminal?.success) && (await waitMode('PERSISTENT_IDLE')).ok;
        await pause(quietMs);
        const window = observer.native.filter((event) => event.index > mark);
        const stop = eventsAfterStop(window, submitted.commandId);
        detail = { outcome: submitted.entry.outcome, stopViolations: stop.violations.length };
        return { ok, mode: observer.last?.runtimeMode, detail, invariants: [
          { id: 'STOPPED_CHARACTER_NEW_ATTACK', status: stop.boundaryFound && stop.violations.length ? 'FAIL' : 'PASS' },
          ...commonInvariants(ctx, observer, index),
        ] };
      } else if (action === 'START_AGAIN' || action === 'STOP_WHEN_IDLE') {
        const submitted = await submit(ctx, result, key, () => ctx.api.automation(action === 'START_AGAIN' ? 'start' : 'stop'));
        ok = rejected(submitted);
        detail = 'HTTP ' + submitted.response.status + ' ' + (submitted.entry.reasonCode ?? '');
      } else if (action === 'WAIT') {
        await pause(waitMs);
      } else if (action === 'REFRESH_WEB') {
        const [state, events] = await Promise.all([ctx.api.state(), ctx.api.webEvents()]);
        ok = state.ok && events.ok;
        detail = [state.status, events.status];
      } else if (action === 'RECONNECT') {
        const login = await ctx.api.reconnect();
        ok = login.ok;
        detail = login.status;
      } else {
        return { ok: false, detail: 'UNSUPPORTED_LIVE_ACTION', mode: observer.last?.runtimeMode, invariants: [] };
      }
      await observer.poll();
      return { ok, mode: observer.last?.runtimeMode, detail, invariants: commonInvariants(ctx, observer, index) };
    },
  };
}

function commonInvariants(ctx, observer, index) {
  const out = [{ id: 'DEAD_CHARACTER_ATTACK', status: attacksWhileDead(observer.native).length ? 'FAIL' : 'PASS' }];
  if (ctx.authority) {
    try {
      const rows = ctx.authority.readAgentState(ctx.charId);
      const instances = new Set(rows.map((row) => row.runtimeInstanceId).filter(Boolean));
      out.push({ id: 'CONTROLLER_COUNT', status: rows.length <= 1 && instances.size <= 1 ? 'PASS' : 'FAIL' });
    } catch {
      out.push({ id: 'CONTROLLER_COUNT', status: 'N/A' });
    }
  }
  if (index % 10 === 0) {
    const probe = probeOpenKoreProcesses();
    out.push({ id: 'OPENKORE_PROCESS_COUNT', status: probe.available ? (probe.count === 0 ? 'PASS' : 'FAIL') : 'N/A' });
  }
  return out;
}
