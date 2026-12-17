import {expect, it} from 'vitest';
import vm from 'node:vm';
import ts from 'typescript';
import {createCombatLog} from '../../ops/ro-stack/dashboard/combat-log-push.mjs';
import {base, events, item} from '../../scripts/fixtures/g285-combat-frame.mjs';
import {loadDashboardCore} from '../../scripts/lib/load-dashboard-core.mjs';
import { playerPageSource } from '../../scripts/lib/player-page-source.mjs';

// Combat has its own character/generation, including before the state full arrives.
function client(character: number | null, {delay = false, renderFails = false, nativeCharacter = 150001} = {}) {
  const app = playerPageSource();
  const ast = ts.createSourceFile('app.js', app, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const functions = ast.statements.filter(s => ts.isFunctionDeclaration(s) &&
    ['openStateStream', 'closeStateStream', 'closeStateStreamTemporarily'].includes(s.name!.text));
  const sources: Source[] = [], rows: unknown[] = [];
  class Source {
    readyState = 1;
    listeners = new Map<string, (event: {data: string}) => void>();
    constructor() { sources.push(this); }
    addEventListener(type: string, fn: (event: {data: string}) => void) { this.listeners.set(type, fn); }
    emit(data: unknown) { this.listeners.get('combat')!({data: JSON.stringify(data)}); }
    close() { this.readyState = 2; }
  }
  let now = 1000;
  const log = createCombatLog({renderEvent: (row: unknown) => {
    if (renderFails) throw Error('render failed');
    rows.push(row);
  }, renderMarker() {}, renderBatch: undefined});
  let resolve!: (value: typeof log) => void, reject!: (error: Error) => void;
  const ready = new Promise<typeof log>((yes, no) => {resolve = yes; reject = no;});
  if (!delay) resolve(log);
  const errors: unknown[][] = [];
  const c = vm.createContext({console: {error: (...args: unknown[]) => errors.push(args)}, EventSource: Source, AbortController, TextDecoder,
    setTimeout: () => {throw Error('combat must not schedule a timer');}, clearTimeout() {},
    Date: class extends Date {static now() {return now;}}, combatLogReady: ready, character, nativeCharacter});
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: c});
  vm.runInContext(`
    let lastState = character === null ? null : {character: {charId: character}};
    let stateStream = null, stateStreamInterest = null, stateStreamSeenAt = 0, stateStreamSeenStream = null;
    let inventoryLoading = false, nativeLogGeneration = 1, nativeLogSyncedAt = 0, taken = false;
    const nativeLogCharacterId = nativeCharacter, webViewerId = 'receipt-test', document = {hidden: false};
    const stateStreamWaiting = {expireIfDue: () => false, waiting: () => true};
    const stateStreamSession = {isTaken: () => taken, connect: () => ({token: 'receipt', resume: false})};
    const stateStreamResubscribe = {waiting: () => false};
    const connectionLock = {isExpired: () => false, isLocked: () => false};
    const stateDeltaClient = {lastCid: () => null, lastId: () => null};
    const currentWebInterest = () => 'combat', ObservationInterest = {NO_WEB: 'none'};
    const setInventoryLoading = () => {}, renderNativeLogFreshness = () => {};
    ${functions.map(s => s.getText(ast)).join('\n')}
    openStateStream();
    this.received = () => stateStreamSeenAt;
    this.reopen = () => {closeStateStream(); openStateStream();};
    this.nextGeneration = () => {nativeLogGeneration++;};
    this.take = () => {taken = true;};
  `, c);
  const settle = async () => {await ready.catch(() => {}); await Promise.resolve(); await Promise.resolve();};
  return {c, rows, sources, errors, settle, resolve: () => resolve(log), reject,
    tick: (ms = 1000) => {now += ms;}};
}

for (const character of [null, 7]) it(`combat renders and refreshes health independently of state character ${character}`, async () => {
  const h = client(character);
  h.sources[0].emit(base()); await h.settle();
  expect(h.c.received()).toBe(1000);
  h.tick();
  h.sources[0].emit(events([item(1)])); await h.settle();
  expect(h.rows).toHaveLength(1);
  expect(h.c.received()).toBe(2000);
});

it('receipt is synchronous and a delayed module cannot extend the silence clock', async () => {
  const h = client(null, {delay: true});
  h.sources[0].emit(base());
  expect(h.c.received()).toBe(1000);
  h.tick(20_000); h.resolve(); await h.settle();
  expect(h.c.received()).toBe(1000);
});

it('a failed LOG render cannot suppress transport receipt', async () => {
  const h = client(null, {renderFails: true});
  h.sources[0].emit(base()); await h.settle();
  h.tick(); h.sources[0].emit(events([item(1)])); await h.settle();
  expect(h.c.received()).toBe(2000);
  expect(h.errors).toHaveLength(1);
});

it('a failed LOG module cannot suppress transport receipt', async () => {
  const h = client(null, {delay: true});
  h.sources[0].emit(base()); h.reject(Error('module failed')); await h.settle();
  expect(h.c.received()).toBe(1000);
  expect(h.errors).toHaveLength(1);
});

it('foreign events, stale transport and TAKEN cannot render or refresh health', async () => {
  const h = client(null), source = h.sources[0];
  source.emit(base()); await h.settle();
  h.tick(); source.emit(events([item(1)], {cid: 99})); await h.settle();
  expect(h.c.received()).toBe(1000);
  h.c.reopen(); source.emit(events([item(1)])); await h.settle();
  expect(h.c.received()).toBe(1000);
  h.c.take(); h.sources[1].emit(events([item(1)])); await h.settle();
  expect(h.c.received()).toBe(1000);
  expect(h.rows).toHaveLength(0);
});

it('malformed JSON and non-object combat cannot refresh health', async () => {
  const h = client(null), source = h.sources[0];
  source.listeners.get('combat')!({data: '{'});
  for (const frame of [null, [], 1, 'text', {cid: 99}]) source.emit(frame);
  await h.settle();
  expect(h.c.received()).toBe(0);
  expect(h.rows).toHaveLength(0);
});

it('an unselected combat character cannot accept zero-coercing ids as receipt', async () => {
  const h = client(null, {nativeCharacter: 0});
  for (const cid of [null, '', false, [], 0]) h.sources[0].emit({cid});
  await h.settle();
  expect(h.c.received()).toBe(0);
  expect(h.rows).toHaveLength(0);
});

it('late generation callbacks cannot render or rewrite their earlier receipt', async () => {
  const h = client(null, {delay: true});
  h.sources[0].emit(base()); h.sources[0].emit(events([item(1)]));
  h.c.nextGeneration(); h.tick(); h.resolve(); await h.settle();
  expect(h.c.received()).toBe(1000);
  expect(h.rows).toHaveLength(0);
});
