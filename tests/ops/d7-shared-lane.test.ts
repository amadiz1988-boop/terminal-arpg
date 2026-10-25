import { describe, it, expect } from 'vitest';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { runClassicAppInContext } from '../../scripts/lib/classic-app-fixture.mjs';

const dash = (name: string) => readFileSync(new URL(`../../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
const app = dash('app.js');
function slice(from: string, to: string) {
  const start = app.indexOf(from), end = app.indexOf(to, start + from.length);
  if (start < 0 || end < 0) throw new Error(`Missing app fixture section: ${from}`);
  return app.slice(start, end);
}
function rig() {
  const nodes = new Map(), requests: any[] = [], timers = new Map();
  let serial = 0;
  const node = (key: string) => {
    if (!nodes.has(key)) nodes.set(key, { textContent: '', addEventListener() {} });
    return nodes.get(key);
  };
  const c: any = vm.createContext({ console, AbortController, performance, crypto: { randomUUID },
    setTimeout: (fn: any, ms: number) => { timers.set(++serial, { fn, ms }); return serial; },
    clearTimeout: (id: number) => timers.delete(id), $: node,
    stateStreamSession: { isTaken: () => false, generation: () => 1 },
    statCost: (value: number) => 2 + Math.floor((value - 1) / 10),
    characterCommandMeta: () => ({ commandId: randomUUID() }),
    beginExperienceTrace: () => null, markExperienceRequest() {}, markExperienceResponse() {},
    markExperienceAuthoritative() {}, settleExperienceTrace() {}, stopStatHold() {},
    setCharacter: () => { c.display = c.view(); },
    api: (path: string, options: any) => new Promise((resolve, reject) => {
      requests.push({ path, body: JSON.parse(options.body), resolve, reject });
    }),
  });
  c.globalThis = c;
  for (const name of ['state-delta.js', 'state-delta-commands.js']) vm.runInContext(dash(name), c);
  runClassicAppInContext(`
    let lastState = { character: { charId: 7 }, derived: {
      str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 100,
      domainRevisions: { stat: 1 }, skillPoint: 8,
      skills: [{ id: 1, level: 1, up: true }, { id: 2, level: 1, up: true }]
    }};
    const pendingItemCommands = new Map(), optimisticItemActions = new Map();
    ${slice('let statHoldDelay =', '\nfunction stopStatHold()')}
    ${slice("$('#skillList').onclick =", "\n$('#skillList').onchange")}
    this.add = addStatusPoint;
    this.state = () => lastState;
    this.view = () => statDisplayDerived(lastState.character, lastState.derived);
    this.pending = () => statCommandQueue.length + skillCommandProjections.size;
    this.change = () => { resetAppCommandScope(); lastState = { character: { charId: 8 }, derived: lastState.derived }; };
  `, c, app);
  return { c, node, requests, timers,
    skill(id = 1) {
      const button = { disabled: false, dataset: { skillId: String(id) } };
      return { button, done: node('#skillList').onclick({ target: { closest: () => button } }) };
    },
    push(index: number, status: string, extra = {}) {
      const r = requests[index];
      c.StateDelta.commands.deliver({ command: { commandId: r.body.commandId, charId: 7,
        action: r.path === '/api/status-point' ? 'stat_point' : 'skill_point', status, reasonCode: null, ...extra } });
    },
    deadline() { for (const [id, timer] of [...timers]) if (timer.ms === 15000) { timers.delete(id); timer.fn(); } },
  };
}
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };

describe('D7 shared UI lane / Native receipt values', () => {
  it('stat confirmation uses value/points/applied without a snapshot or a second request', async () => {
    const h = rig(), done = h.c.add('str');
    h.push(0, 'CONFIRMED', { receipt: { stat: 'str', value: 4, points: 91, applied: 3 } });
    await flush();
    expect(h.c.view().str).toBe(4);
    expect(h.c.view().statusPoint).toBe(91);
    expect((await done).accepted).toBe(true);
    expect(h.c.pending()).toBe(0);
    expect(h.requests.map(r => r.path)).toEqual(['/api/status-point']);
  });
});
