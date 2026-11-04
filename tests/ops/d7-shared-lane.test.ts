import { describe, it, expect } from 'vitest';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { runClassicAppInContext } from '../../scripts/lib/classic-app-fixture.mjs';
import {loadDashboardCore} from '../../scripts/lib/load-dashboard-core.mjs';
import { ITEM_ACTIONS } from '../../ops/ro-stack/command-table.mjs';

const dash = (name: string) => readFileSync(new URL(`../../ops/ro-stack/dashboard/${name}`, import.meta.url), 'utf8');
const app = dash('app.js');
function slice(from: string, to: string) {
  const start = app.indexOf(from), end = app.indexOf(to, start + from.length);
  if (start < 0 || end < 0) throw new Error(`Missing app fixture section: ${from}`);
  return app.slice(start, end);
}
function rig() {
  const nodes = new Map(), timers = new Map(), events = new Map(), lifecycle = new Map();
  const requests: { path: string; body: Record<string, unknown>; resolve: (value: unknown) => void; reject: (error: unknown) => void }[] = [];
  let serial = 0;
  const node = (key: string) => {
    if (!nodes.has(key)) nodes.set(key, { textContent: '', addEventListener() {} });
    return nodes.get(key);
  };
  const c = vm.createContext({ GhostIslandItemActions: Object.freeze([...ITEM_ACTIONS]), console, AbortController, performance, crypto: { randomUUID },
    setTimeout: (fn: () => void, ms: number) => { timers.set(++serial, { fn, ms }); return serial; },
    clearTimeout: (id: number) => timers.delete(id), $: node,
    document: { addEventListener: (name: string, handler: (event: object) => unknown) => events.set(name, handler) },
    addEventListener: (name: string, handler: (event: object) => unknown) => lifecycle.set(name, [...(lifecycle.get(name) ?? []), handler]),
    authoritativePositionOf: () => null, nonConsumableTravelItemIds: new Set(),
    closeCardArtPreview() {}, playCombatSound() {}, setInventory() {}, setEquipment() {},
    stateStreamSession: { isTaken: () => false, generation: () => 1 },
    statCost: (value: number) => 2 + Math.floor((value - 1) / 10),
    characterCommandMeta: () => ({ commandId: randomUUID() }),
    beginExperienceTrace: () => null, markExperienceRequest() {}, markExperienceResponse() {},
    markExperienceAuthoritative() {}, settleExperienceTrace() {}, stopStatHold() {},
    setCharacter: () => { c.display = c.view(); },
    api: (path: string, options: { body: string }) => new Promise((resolve, reject) => {
      requests.push({ path, body: JSON.parse(options.body), resolve, reject });
    }),
  });
  c.globalThis = c;
  loadDashboardCore({files: ['state-delta', 'state-delta-view', 'state-delta-commands'], autoRequires: false, context: c});
  runClassicAppInContext(`
    let lastState = { character: { charId: 7 }, derived: {
      str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 100,
      domainRevisions: { stat: 1 }, skillPoint: 8,
      skills: [{ id: 1, level: 1, up: true }, { id: 2, level: 1, up: true }]
    }};
    const pendingItemCommands = new Set(), optimisticItemActions = new Map(), pushedStateWaiters = new Set();
    let inventoryLoading = false, inventoryItemClickTimer = null;
    let selectedCardItemKey = '', selectedCardBinId = null, selectedCardInventoryIndex = null;
    let inventoryItems = [{ itemKey: 'potion', itemId: 501, amount: 5, category: 'usable' }];
    lastState.inventory = inventoryItems;
    const equipmentSlotBits = [];
    ${slice('const characterBaseStatKeys', '\nfunction characterCommandMeta')}
    ${slice('function inventoryIdentityOf(', '\nfunction compatibleCardTargets(')}
    ${slice('function itemEquipmentEntry(', '\nfunction ', )}
    ${slice('function equippedItemEntries(', '\nfunction setInventoryLoading(')}
    ${slice('let statHoldDelay =', '\nfunction stopStatHold()')}
    ${slice("$('#skillList').onclick =", "\n$('#firstJobChoices').onclick")}
    ${app.slice(app.indexOf('function setItemActionNotice('))}
    this.add = addStatusPoint;
    this.state = () => lastState;
    this.view = () => statDisplayDerived(lastState.character, lastState.derived);
    this.pending = () => statCommandQueue.length + skillCommandProjections.size + pendingItemCommands.size;
    this.native = fields => {
      lastState = { ...lastState, derived: mergeProjectedDerived(lastState.derived, fields) };
      setCharacter(lastState.character, lastState.derived);
    };
    this.nativeFrame = fields => this.native(StateDelta.project(fields, 7, lastState).derived);
    this.change = () => { resetAppCommandScope(); lastState = { character: { charId: 8 }, derived: lastState.derived }; };
  `, c, app);
  return { c, node, requests, timers,
    page(name: string) { for (const handler of lifecycle.get(name) ?? []) handler({ persisted: true }); },
    item() {
      const item = { dataset: { itemKey: 'potion', action: 'use' }, classList: { add() {}, remove() {} } };
      return events.get('dblclick')({ target: { closest: () => item } });
    },
    skill(id = 1) {
      const button = { disabled: false, dataset: { skillId: String(id) } };
      return { button, done: node('#skillList').onclick({ target: { closest: () => button } }) };
    },
    push(index: number, status: string, extra = {}) {
      const r = requests[index];
      c.StateDelta.commands.deliver({ command: { commandId: r.body.commandId, charId: 7,
        action: r.path === '/api/status-point' ? 'allocate_stat_point' : r.path === '/api/item-action' ? 'use_item' : 'allocate_skill_point', status, reasonCode: null, ...extra } });
    },
    deadline() { for (const [id, timer] of timers) if (timer.ms === 15000) { timers.delete(id); timer.fn(); } },
  };
}
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };

describe('D7 shared UI lane / stat Native fields and receipt-only settlement', () => {
  it.each(['fields-first', 'closed-first'])('raw Native stats retire closed slots without a stat revision with %s ordering', async order => {
    const h = rig();
    const fields = () => h.c.nativeFrame({ stats: { str: 9, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, points: 84 } });
    fields(); // A field accepted before submission cannot retire later intents.
    for (let i = 0; i < 8; i++) void h.c.add('str');
    if (order === 'fields-first') fields();
    for (let i = 0; i < 8; i++) h.push(i, 'FAILED', { reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' });
    await flush();
    if (order === 'closed-first') {
      expect(h.c.pending()).toBe(8);
      const overflow = h.c.add('agi');
      expect(h.requests).toHaveLength(8);
      expect((await overflow).reason).toBe('queue_full');
      h.c.nativeFrame({ skp: 7 });
      expect(h.c.pending()).toBe(8);
      h.c.native({ str: 50, statusPoint: 0, domainRevisions: { stat: 0 } });
      expect(h.c.pending()).toBe(8); // Rejected stale fields are not accepted freshness.
      h.c.nativeFrame({ stats: { str: 9 } });
      expect(h.c.pending()).toBe(8); // Wait for the points field as well.
      fields();
    }
    expect(h.c.pending()).toBe(0);
    expect(h.c.view()).toMatchObject({ str: 9, statusPoint: 84 });
    expect(h.c.state().derived.domainRevisions.stat).toBe(1);
    const next = h.c.add('agi');
    expect(h.requests).toHaveLength(9);
    h.c.change(); await next;
  });

  it.each([['stat', 'resolve'], ['stat', 'reject']])('HTTP %s %s can enrich a receiptless terminal without another push', async (kind, transport) => {
    const h = rig(), done = kind === 'stat' ? h.c.add('str') : h.skill().done;
    h.push(0, 'CONFIRMED'); await flush();
    const command = { commandId: h.requests[0].body.commandId, charId: 7, action: `allocate_${kind}_point`, status: 'CONFIRMED',
      receipt: kind === 'stat' ? { stat: 'str', value: 4, points: 91, applied: 3 } : { skillId: 1, level: 5, points: 0, up: false } };
    if (transport === 'resolve') h.requests[0].resolve({ command });
    else h.requests[0].reject(Object.assign(new Error('lost acceptance'), { data: { command } }));
    await flush();
    expect(h.c.pending()).toBe(0);
    if (kind === 'stat') expect((await done).accepted).toBe(true);
    else await done;
    expect(h.c.view()).toMatchObject({ str: 1, statusPoint: 100, skillPoint: 8 });
    expect(h.c.state().derived.skills[0]).toMatchObject({ level: 1, up: true });
    expect(h.requests).toHaveLength(1);
  });
  it('an existing item action occupies the same eight slots and is blocked when stat/skill fill them', async () => {
    const h = rig(), item = h.item();
    for (let i = 0; i < 6; i++) void h.c.add('str');
    const skill = h.skill();
    expect(h.requests.map(r => r.path)).toEqual(['/api/item-action', ...Array(6).fill('/api/status-point'), '/api/skill-point']);
    const overflow = h.c.add('agi');
    expect(h.requests).toHaveLength(8);
    expect((await overflow).reason).toBe('queue_full');
    h.push(0, 'REJECTED', { reasonCode: 'item_not_found' });
    await item;
    void h.c.add('agi');
    expect(h.requests).toHaveLength(9);
    await h.item();
    expect(h.requests).toHaveLength(9);
    h.c.change(); await skill.done;
  });
  it.each(['stat'])('a late %s receipt enriches the same terminal without notifying ordinary observers twice', async kind => {
    const h = rig(), skill = kind === 'skill' ? h.skill() : null;
    const done = skill?.done ?? h.c.add('str');
    let updates = 0;
    void h.c.StateDelta.commands.wait(h.requests[0].body.commandId, { charId: 7, until: () => false, timeoutMs: null,
      onUpdate: () => { updates++; } });
    h.push(0, 'CONFIRMED'); await flush();
    expect(h.c.pending()).toBe(1);
    expect(updates).toBe(1);
    h.push(0, 'CONFIRMED', { receipt: kind === 'stat'
      ? { stat: 'str', value: 4, points: 91, applied: 3 }
      : { skillId: 1, level: 5, points: 0, up: false } });
    await flush();
    expect(h.c.pending()).toBe(0);
    await done;
    expect(kind === 'stat' ? h.c.view().str : h.c.state().derived.skills[0].level).toBe(1);
    expect(updates).toBe(1);
    h.c.change();
  });

  it.each(['foreign', 'wrong-key', 'malformed'])('%s receipt cannot settle or supply allocation values', async mode => {
    const h = rig(), done = h.c.add('str');
    h.push(0, 'CONFIRMED', { ...(mode === 'foreign' ? { charId: 8 } : {}), receipt:
      { stat: mode === 'wrong-key' ? 'agi' : 'str', value: mode === 'malformed' ? -1 : 50, points: 0, applied: 1 } });
    await flush();
    expect(h.c.pending()).toBe(1);
    expect(h.c.view().str).toBe(1);
    expect(h.c.view().statusPoint).toBe(100);
    expect(h.requests).toHaveLength(1);
    h.c.change(); await done;
  });

  it('receipt values do not overwrite newer Native fields and a snapshot never confirms an intent', async () => {
    const h = rig(), done = h.c.add('str'), skill = h.skill();
    h.c.native({ str: 9, statusPoint: 77, skills: [{ id: 1, level: 7, up: false }], skillPoint: 3,
      basicSkillLevel: 7, domainRevisions: { stat: 2, inventory: 2, vitals: 2 } });
    expect(h.c.pending()).toBe(2);
    h.push(0, 'CONFIRMED', { receipt: { stat: 'str', value: 4, points: 91, applied: 3 } });
    h.push(1, 'CONFIRMED', { receipt: { skillId: 1, level: 5, points: 0, up: true } });
    await done; await skill.done;
    expect(h.c.view()).toMatchObject({ str: 9, statusPoint: 77, skillPoint: 3, basicSkillLevel: 7 });
    expect(h.c.state().derived.skills[0]).toMatchObject({ level: 7, up: false });
    expect(h.c.pending()).toBe(0);
    expect(h.requests).toHaveLength(2);
  });

  it('successive allocation deltas are the only values even when both receipts settle first', async () => {
    const h = rig(), first = h.c.add('str'), second = h.c.add('str');
    h.c.native({ str: 2, statusPoint: 98, domainRevisions: { stat: 2 } });
    h.push(0, 'CONFIRMED', { receipt: { stat: 'str', value: 2, points: 98, applied: 1 } });
    await first;
    h.push(1, 'CONFIRMED', { receipt: { stat: 'str', value: 3, points: 96, applied: 1 } });
    await second;
    expect(h.c.pending()).toBe(0);
    expect(h.c.view()).toMatchObject({ str: 2, statusPoint: 98 });
    h.c.native({ str: 3, statusPoint: 96, domainRevisions: { stat: 3 } });
    expect(h.c.view()).toMatchObject({ str: 3, statusPoint: 96 });
    h.push(0, 'CONFIRMED', { receipt: { stat: 'str', value: 2, points: 98, applied: 1 } });
    await flush();
    expect(h.c.view()).toMatchObject({ str: 3, statusPoint: 96 });
    expect(h.requests).toHaveLength(2);
  });

  it.each(['before', 'between', 'after'])('out-of-order stat receipts never supply values with fields %s receipts', async order => {
    const h = rig(), first = h.c.add('str'), second = h.c.add('str');
    const fields = () => h.c.native({ str: 5, statusPoint: 92, domainRevisions: { stat: 3 } });
    if (order === 'before') fields();
    h.push(1, 'CONFIRMED', { receipt: { stat: 'str', value: 50, points: 0, applied: 3 } });
    await second;
    expect(h.c.view()).toMatchObject(order === 'before' ? { str: 5, statusPoint: 92 } : { str: 1, statusPoint: 100 });
    if (order === 'between') fields();
    h.push(0, 'CONFIRMED', { receipt: { stat: 'str', value: 2, points: 98, applied: 1 } });
    await first;
    if (order === 'after') fields();
    expect(h.c.view()).toMatchObject({ str: 5, statusPoint: 92 });
    expect(h.c.pending()).toBe(0);
  });

  it('BFCache resumes the original IDs once, and changing owner permanently ignores late completions', async () => {
    const h = rig(), stat = h.c.add('str'), skill = h.skill();
    h.page('pagehide'); await flush();
    h.push(0, 'CONFIRMED', { receipt: { stat: 'str', value: 4, points: 91, applied: 3 } });
    h.push(1, 'CONFIRMED', { receipt: { skillId: 1, level: 5, points: 0, up: true } });
    h.page('pageshow'); await flush();
    await stat; await skill.done;
    expect(h.c.pending()).toBe(0);
    expect(h.requests).toHaveLength(2);
    const oldStat = h.c.add('agi'), oldSkill = h.skill(2);
    h.c.change(); await oldStat; await oldSkill.done;
    const before = JSON.stringify(h.c.state());
    h.push(2, 'CONFIRMED', { receipt: { stat: 'agi', value: 50, points: 0, applied: 49 } });
    h.push(3, 'CONFIRMED', { receipt: { skillId: 2, level: 50, points: 0, up: false } });
    await flush();
    expect(JSON.stringify(h.c.state())).toBe(before);
    expect(h.requests).toHaveLength(4);
  });

  it('stat receipt settles without supplying values or a second request', async () => {
    const h = rig(), done = h.c.add('str');
    h.push(0, 'CONFIRMED', { receipt: { stat: 'str', value: 4, points: 91, applied: 3 } });
    await flush();
    expect(h.c.view().str).toBe(1);
    expect(h.c.view().statusPoint).toBe(100);
    expect((await done).accepted).toBe(true);
    expect(h.c.pending()).toBe(0);
    h.c.native({ str: 4, statusPoint: 91, domainRevisions: { stat: 2 } });
    expect(h.c.view()).toMatchObject({ str: 4, statusPoint: 91 });
    expect(h.requests.map(r => r.path)).toEqual(['/api/status-point']);
  });

  it('skill preserves Native values and ordinary terminal settlement while Native only sends skp', async () => {
    const h = rig(), skill = h.skill();
    expect(skill.button.disabled).toBe(true);
    expect(h.c.state().derived.skills[0]).toMatchObject({ level: 1, up: true });
    expect(h.c.state().derived.skillPoint).toBe(8);
    h.c.nativeFrame({ skp: 6 });
    expect(h.c.state().derived.skillPoint).toBe(6);
    expect(h.c.state().derived.skills[0].level).toBe(1);
    h.push(0, 'CONFIRMED');
    await skill.done;
    expect(skill.button.disabled).toBe(false);
    expect(h.c.pending()).toBe(0);
    expect(h.requests.map(r => r.path)).toEqual(['/api/skill-point']);
  });

  it('stat and skill share eight slots including a deadline and a stale closed outcome', async () => {
    const h = rig();
    for (let i = 0; i < 7; i++) void h.c.add('str');
    const skill = h.skill();
    expect(h.requests).toHaveLength(8);
    h.deadline(); await flush();
    expect(h.node('#skillNotice').textContent).toBe('結果確認中');
    h.push(0, 'FAILED', { reasonCode: 'RUNTIME_RESTARTED_RESULT_UNKNOWN' });
    await flush();
    const overflow = h.c.add('agi');
    expect(h.requests).toHaveLength(8);
    expect((await overflow).reason).toBe('queue_full');
    const blocked = h.skill(2); await blocked.done;
    expect(h.requests).toHaveLength(8);
    expect(h.c.pending()).toBe(8);
    h.push(1, 'REJECTED', { reasonCode: 'insufficient_status_points' });
    await flush();
    void h.c.add('agi');
    expect(h.requests).toHaveLength(9);
    h.c.change(); await skill.done;
  });
});
