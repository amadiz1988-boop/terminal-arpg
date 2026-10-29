import {expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createCombatLog} from '../../ops/ro-stack/dashboard/combat-log-push.mjs';
import {base, events, item} from '../../scripts/fixtures/g285-combat-frame.mjs';

// Combat has its own character/generation, including before the state full arrives.
function client(character: number | null) {
  const app = readFileSync('ops/ro-stack/dashboard/app.js', 'utf8');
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
  const log = createCombatLog({renderEvent: (row: unknown) => {rows.push(row);}, renderMarker() {}, renderBatch: undefined});
  const c = vm.createContext({console, EventSource: Source, AbortController, TextDecoder,
    setTimeout: () => {throw Error('combat must not schedule a timer');}, clearTimeout() {},
    Date: class extends Date {static now() {return now;}}, combatLogReady: Promise.resolve(log), character});
  vm.runInContext(readFileSync('ops/ro-stack/dashboard/state-delta.js', 'utf8'), c);
  vm.runInContext(`
    let lastState = character === null ? null : {character: {charId: character}};
    let stateStream = null, stateStreamInterest = null, stateStreamSeenAt = 0, stateStreamSeenStream = null;
    let inventoryLoading = false, nativeLogGeneration = 1, nativeLogSyncedAt = 0;
    const nativeLogCharacterId = 150001, webViewerId = 'receipt-test', document = {hidden: false};
    const stateStreamWaiting = {expireIfDue: () => false, waiting: () => true};
    const stateStreamSession = {isTaken: () => false, connect: () => ({token: 'receipt', resume: false})};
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
  `, c);
  const settle = async () => {await c.combatLogReady; await Promise.resolve();};
  return {c, rows, sources, settle, tick: () => {now += 1000;}};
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

it('foreign, stale transport and stale generation combat cannot render or refresh health', async () => {
  const h = client(null), source = h.sources[0];
  source.emit(base({cid: 99})); await h.settle();
  expect(h.c.received()).toBe(0);
  source.emit(base()); h.c.nextGeneration(); await h.settle();
  expect(h.c.received()).toBe(0);
  h.c.reopen(); source.emit(base()); await h.settle();
  expect(h.c.received()).toBe(0);
  expect(h.rows).toHaveLength(0);
});
