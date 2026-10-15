import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
import { readPlayerGameplayCommands } from '../ops/ro-stack/player-gameplay-log.mjs';

const app = readFileSync('ops/ro-stack/dashboard/app.js', 'utf8');
const source = readFileSync('ops/ro-stack/dashboard/native-log-presentation.js', 'utf8');
const account = { accountId: 2000138, characterId: 150094 };
const id = n => `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`;
const wall = second => `2026-10-15 21:00:${String(second).padStart(2, '0')}.000000`;
const utc = second => `2026-10-15T13:00:${String(second).padStart(2, '0')}.000Z`;
function extract(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  let depth = 0;
  for (let i = app.indexOf('{', start); i < app.length; i++) {
    if (app[i] === '{') depth++;
    if (app[i] === '}' && --depth === 0) return app.slice(start, i + 1);
  }
  throw new Error(name);
}
function fixture() {
  const log = { children: [], scrollHeight: 100, scrollTop: 0,
    append(...rows) { for (const row of rows) this.insertBefore(row, null); },
    insertBefore(row, before) {
      const old = this.children.indexOf(row);
      if (old >= 0) this.children.splice(old, 1);
      const index = before ? this.children.indexOf(before) : this.children.length;
      this.children.splice(index, 0, row);
      row.remove = () => this.children.splice(this.children.indexOf(row), 1);
    },
    get childElementCount() { return this.children.length; },
    get firstElementChild() { return this.children[0]; },
  };
  const context = { gameplayLogCursor: null, gameplayStatusKey: null,
    nativeLogCharacterId: account.characterId, nativeLogGeneration: 0,
    nativeCombatEventId: '0', nativeLogMap: 'prt_fild08', nativeLogGroup: '',
    nativeLogOccurredAt: 0, nativeLogSyncedAt: 0, eventLines: [],
    nativeCombatEventIds: new Set(), performance: { now: () => 1 },
    $: selector => selector === '#log' ? log : {},
    document: { createElement: () => ({ append(...children) { this.children = children; } }) },
    eventClass: () => 'system', localize: line => line,
  };
  vm.createContext(context);
  vm.runInContext(extract('insertLogRow'), context);
  vm.runInContext(source, context);
  Object.assign(context, context.GhostIslandNativeLog.createPresentation({
    state: context, document: context.document, performance: context.performance,
    eventLines: context.eventLines, nativeCombatEventIds: context.nativeCombatEventIds,
    $: context.$, eventClass: context.eventClass, localize: context.localize,
    eventNode: (...args) => context.eventNode(...args), insertLogRow: context.insertLogRow,
    mapDisplayName: map => map, shouldRenderPlayerLog: () => true,
    renderEventDelta: () => { log.children.length = 0; },
    playInterfaceEventSound: () => {}, requestAnimationFrame: fn => fn(), presentCombatEvent: () => {},
  }));
  vm.runInContext(extract('renderGameplayLogDelta'), context);
  const combat = (n, second) => ({ cursor: String(n), eventId: `${id(1)}:${n}`,
    id: `combat:${id(1)}:${n}`, charId: account.characterId, map: 'prt_fild08',
    executionEpoch: '1', at: utc(second), occurredAt: utc(second), line: `battle ${n}` });
  const confirm = (n, second) => ({ id: id(n), at: wall(second), line: `confirm ${n}` });
  const lines = () => log.children.map(row => row.children[1].textContent);
  const ordered = () => assert.deepEqual(log.children.map(row => row.logAt),
    log.children.map(row => row.logAt).sort((a, b) => a - b));
  return { context, log, combat, confirm, lines, ordered };
}

test('cold start establishes only a baseline, then returns a new confirmation', async () => {
  const initial = await readPlayerGameplayCommands(async sql => {
    assert.match(sql, /ORDER BY c.confirmed_at DESC,c.command_id DESC LIMIT 1;/);
    return `${id(30)}\tstop_farm\tCONFIRMED\t${wall(30)}`;
  }, account, null);
  assert.deepEqual(initial.events, []);
  assert.equal(initial.cursor, `${wall(30)}|${id(30)}`);
  const next = await readPlayerGameplayCommands(async sql => {
    assert.match(sql, /c.confirmed_at > '2026-10-15 21:00:30.000000'/);
    return `${id(31)}\tstart_farm\tCONFIRMED\t${wall(31)}`;
  }, account, initial.cursor);
  assert.deepEqual(next.events.map(event => event.id), [id(31)]);
});
test('an empty ledger baseline still permits its first new confirmation', async () => {
  const baseline = await readPlayerGameplayCommands(async () => '', account, null);
  assert.ok(baseline.cursor);
  const first = await readPlayerGameplayCommands(async sql => {
    assert.match(sql, /ORDER BY c.confirmed_at ASC,c.command_id ASC/);
    return `${id(1)}\tstart_farm\tCONFIRMED\t${wall(1)}`;
  }, account, baseline.cursor);
  assert.equal(first.events.length, 1);
});
test('both arrival orders, overlapping confirmation batches and old response cursors', () => {
  const f = fixture();
  f.context.renderNativeCombatDelta([f.combat(1, 1), f.combat(2, 5)]);
  const events = [f.confirm(2, 2), f.confirm(3, 3), f.confirm(2, 2)];
  const cursor = `${wall(3)}|${id(3)}`;
  f.context.renderGameplayLogDelta({ cursor, events });
  f.context.renderGameplayLogDelta({ cursor: `${wall(2)}|${id(2)}`, events });
  assert.equal(f.context.gameplayLogCursor, cursor);
  assert.equal(f.lines().filter(line => line === 'confirm 2').length, 1);
  f.context.renderNativeCombatDelta([f.combat(3, 4)]);
  f.ordered();
  assert.ok(f.lines().indexOf('confirm 2') < f.lines().indexOf('battle 2'));
  assert.ok(f.lines().indexOf('battle 3') < f.lines().indexOf('battle 2'));
});
test('SSE reconnect/reset preserves current confirmations and rejects replay', () => {
  const f = fixture(), cursor = `${wall(3)}|${id(3)}`, events = [f.confirm(3, 3)];
  f.context.renderNativeCombatDelta([f.combat(1, 1), f.combat(2, 5)]);
  f.context.renderGameplayLogDelta({ cursor, events });
  f.context.renderNativeCombatDelta([f.combat(1, 1), f.combat(2, 5)], true);
  f.context.renderNativeCombatDelta([f.combat(2, 5), f.combat(3, 4)]);
  f.context.renderGameplayLogDelta({ cursor, events });
  assert.equal(f.context.gameplayLogCursor, cursor);
  assert.equal(f.lines().filter(line => line === 'confirm 3').length, 1);
  assert.equal(f.lines().filter(line => line === 'battle 2').length, 1);
  f.ordered();
  f.context.resetNativeLog(account.characterId);
  f.context.renderGameplayLogDelta({ cursor, events: [] });
  assert.equal(f.log.childElementCount, 0);
});
test('an untimed map marker remains before its same-batch new-map combat', () => {
  const f = fixture();
  f.context.renderNativeCombatDelta([f.combat(1, 1)]);
  f.context.updateNativeLogMap('prt_fild05');
  const marker = f.log.children.at(-1);
  f.context.renderNativeCombatDelta([{ ...f.combat(2, 2), map: 'prt_fild05' }]);
  assert.ok(f.log.children.indexOf(marker) < f.lines().indexOf('battle 2'));
  assert.ok(Number.isNaN(marker.logAt), 'a map marker has no authoritative source timestamp');
});
