import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import {
  playerGameplayLiveStatus,
  readPlayerCombatEvents,
  decodePlayerCombatCursor,
  encodePlayerCombatCursor,
  readPlayerGameplayCommands,
} from '../ops/ro-stack/player-gameplay-log.mjs';

const account = { accountId: 2000138, characterId: 150094 };
const startId = '11111111-1111-4111-8111-111111111111';
const stopId = '22222222-2222-4222-8222-222222222222';
const at1 = '2026-09-27 10:00:00.100000';
const at2 = '2026-09-27 10:01:00.200000';
let query = '';
const initial = await readPlayerGameplayCommands(async (statement) => {
  query = statement;
  return [
    `${stopId}\tstop_farm\tCONFIRMED\t${at2}`,
    `${startId}\tstart_farm\tCONFIRMED\t${at1}`,
  ].join('\n');
}, account, null);
assert.match(query, /JOIN `char` ch ON ch\.char_id=c\.char_id AND ch\.account_id=2000138/);
assert.match(query, /JOIN persistent_agent_state s ON s\.char_id=ch\.char_id AND s\.account_id=ch\.account_id/);
assert.match(query, /WHERE c\.char_id=150094 AND c\.command_status='CONFIRMED'/);
assert.match(query, /c\.confirmed_at IS NOT NULL/);
assert.match(query, /LIMIT 24/);
assert.deepEqual(initial.events.map((event) => event.id), [startId, stopId]);
assert.equal(initial.events[0].at, at1);
assert.equal(initial.cursor, `${at2}|${stopId}`);

const next = await readPlayerGameplayCommands(async (statement) => {
  query = statement;
  return `${startId}\tstart_farm\tREJECTED\t${at1}`;
}, account, initial.cursor);
assert.match(query, /c\.confirmed_at > '2026-09-27 10:01:00\.200000'/);
assert.match(query, /ORDER BY c\.confirmed_at ASC,c\.command_id ASC/);
assert.deepEqual(next.events, []);
assert.equal(next.cursor, initial.cursor);
await readPlayerGameplayCommands(async (statement) => {
  assert.match(statement, /LIMIT 24/);
  return '';
}, account, next.cursor, 999);

let queried = false;
const invalid = await readPlayerGameplayCommands(async () => {
  queried = true;
  return '';
}, { accountId: 0, characterId: 150094 }, null);
assert.equal(queried, false);
assert.deepEqual(invalid, { cursor: null, events: [] });

const live = {
  accountId: account.accountId, charId: account.characterId,
  controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
  resident: true, ageMs: 100, updatedAt: at2,
  runtimePhase: 'AUTO_FARM', agentMode: 'AUTO_FARM',
};
assert.deepEqual(playerGameplayLiveStatus(live, account), {
  key: 'AUTO_FARM|AUTO_FARM', at: at2, line: '目前正在掛機',
});
assert.equal(playerGameplayLiveStatus({ ...live, accountId: 999 }, account), null);
assert.equal(playerGameplayLiveStatus({ ...live, charId: 999 }, account), null);
assert.equal(playerGameplayLiveStatus({ ...live, controlOwner: 'OPENKORE' }, account), null);
assert.equal(playerGameplayLiveStatus({ ...live, resident: false }, account), null);
assert.equal(playerGameplayLiveStatus({ ...live, ageMs: 15_001 }, account), null);
assert.equal(playerGameplayLiveStatus({ ...live, runtimePhase: 'IDLE' }, account), null);
assert.equal(playerGameplayLiveStatus({ ...live, runtimePhase: 'IDLE', agentMode: 'PERSISTENT_IDLE' }, account)?.line,
  '角色目前待命中');

const app = await readFile('ops/ro-stack/dashboard/app.js', 'utf8');
const dashboard = await readFile('ops/ro-stack/dashboard.mjs', 'utf8');
function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `missing ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) {
        const begin = source.slice(start - 6, start) === 'async ' ? start - 6 : start;
        return source.slice(begin, index + 1);
      }
    }
  }
  throw new Error(`unclosed ${name}`);
}
const rendered = [];
const log = {
  append(node) { rendered.push(node); },
  get childElementCount() { return rendered.length; },
  get firstElementChild() { return rendered[0]; },
  scrollHeight: 100,
  scrollTop: 0,
};
const context = {
  $: () => log,
  gameplayLogCursor: null,
  gameplayStatusKey: null,
  eventNode: (line, at) => ({ line, at }),
};
vm.createContext(context);
vm.runInContext(extractFunction(app, 'renderGameplayLogDelta'), context);
context.renderGameplayLogDelta({ ...initial, status: playerGameplayLiveStatus(live, account) });
assert.equal(context.gameplayLogCursor, initial.cursor);
assert.deepEqual(rendered.map(({ line }) => line), [
  '掛機啟動指令已確認', '掛機停止指令已確認', '目前正在掛機',
]);
assert.deepEqual(rendered.map(({ at }) => at), [at1, at2, at2]);
context.renderGameplayLogDelta({ cursor: initial.cursor, events: [], status: playerGameplayLiveStatus(live, account) });
assert.equal(rendered.length, 3);
const nodes = [];
const timeContext = {
  document: { createElement() {
    const node = { textContent: '', append(...children) { this.children = children; } };
    nodes.push(node);
    return node;
  } },
  eventClass: () => 'system',
  localize: (line) => line,
  Date: class { constructor() { throw new Error('receipt time must be used'); } },
};
vm.createContext(timeContext);
const nativeLogSource = await readFile('ops/ro-stack/dashboard/native-log-presentation.js', 'utf8');
vm.runInContext(nativeLogSource, timeContext);
Object.assign(timeContext, timeContext.GhostIslandNativeLog.createPresentation({
  state: timeContext, document: timeContext.document, eventClass: timeContext.eventClass, localize: timeContext.localize,
}));
const node = timeContext.eventNode('掛機停止指令已確認', at2);
assert.equal(node.children[0].textContent, '10:01:00');
assert.doesNotMatch(app, /parameters\.set\('gameplayCursor', gameplayLogCursor\)/);
assert.doesNotMatch(app, /renderGameplayLogDelta\(data\.gameplayLog\)/);
assert.match(app, /stream\.addEventListener\('combat'/);
assert.match(dashboard, /readPlayerGameplayCommands\(\s*sql, account, url\.searchParams\.get\('gameplayCursor'\)/);
assert.match(dashboard, /gameplayLog,/);
const combatContext = {
  readPlayerCombatEvents,
  decodePlayerCombatCursor,
  encodePlayerCombatCursor,
  logProjectionInitialLines: 100,
  sql: async () => '',
  nativeCombatEventLineForRow: () => null,
};
vm.createContext(combatContext);
vm.runInContext(extractFunction(dashboard, 'readNativeCombatLog'), combatContext);
assert.equal((await combatContext.readNativeCombatLog(account, null)).reset, true);
const zeroCursor = await combatContext.readNativeCombatLog(account, 'combat:v1:0');
assert.equal(zeroCursor.reset, false);
assert.equal(zeroCursor.cursor, 'combat:v1:0');
combatContext.sql = async () => { throw new Error("persistent_agent_combat_event doesn't exist"); };
const unavailable = await combatContext.readNativeCombatLog(account, 'combat:v1:0');
assert.equal(unavailable.available, false);
assert.equal(unavailable.events.length, 0);
// Exercise the actual route response mapping: PA ledger failure must not fall
// back to session stdout, and an unrelated legacy session keeps its old path.
const routeStart = dashboard.indexOf('cursor: nativeLog');
const routeEnd = dashboard.indexOf('gameplayLog,', routeStart);
const responseMapping = dashboard.slice(routeStart, routeEnd);
const routeContext = {nativeLog: unavailable, session:{projection:{cursor:99}},
  valid:true, rawLines:['You attack Monster Poring (999) - Dmg: 999']};
const unavailableResponse = vm.runInNewContext('({' + responseMapping + '})', routeContext);
assert.equal(unavailableResponse.lines.length, 0);
assert.equal(unavailableResponse.combatEvents.length, 0);
assert.equal(unavailableResponse.cursor, 'combat:v1:0');
routeContext.nativeLog = null;
assert.equal(vm.runInNewContext('({' + responseMapping + '})', routeContext).lines.length, 1);
console.log('PLAYER_GAMEPLAY_LOG_PROJECTION PASS');
