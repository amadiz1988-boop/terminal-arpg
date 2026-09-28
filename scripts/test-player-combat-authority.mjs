import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as gameplay from '../ops/ro-stack/player-gameplay-log.mjs';
import { nativeLifeEventLine } from '../ops/ro-stack/web-observation.mjs';
const account = { accountId: 2000163, characterId: 150105 };
const at = '2026-09-28 13:00:00.123000';
const hit = (eventId) => ({ eventId, eventType: 'MONSTER_HIT', at, map: 'prt_fild05',
  facts: { mobId: 1002, entityId: 999, damage: 42, hpBefore: 100, hpAfter: 58 } });
const project = (e) => gameplay.projectPlayerCombatEvent(e, nativeLifeEventLine);
const row = (e) => [e.eventId, e.eventType, e.map, JSON.stringify(e.facts), e.at].join('\t');

test('ledger target, attack and retry intent never become factual Player Log rows', () => {
  for (const eventType of ['MONSTER_TARGET','MONSTER_ATTACK','ATTACK_RETRY'])
    assert.equal(project({ ...hit(1), eventType }), null);
});
test('positive hit keeps stable ledger identity, source timestamp and observed damage', () => {
  const event = project(hit(12));
  assert.equal(event.id, 'native:12');
  assert.equal(event.eventId, 12);
  assert.equal(event.at, at);
  assert.match(event.line, /Dmg: 42/);
  assert.equal(project({ ...hit(13), facts: { ...hit(13).facts, damage: 0 } }), null);
  assert.equal(project({ ...hit(13), facts: { ...hit(13).facts, hpAfter: 99 } }), null);
  assert.equal(project({ ...hit(13), at: '' }), null);
});
test('kill and acquired loot require concrete authoritative facts', () => {
  assert.match(project({ ...hit(14), eventType: 'MONSTER_KILL' }).line, /died/);
  const loot = { ...hit(15), eventType: 'LOOT_ACQUIRED', facts: { itemId: 909, amount: 2 } };
  assert.match(project(loot).line, /x 2/);
  assert.equal(project({ ...loot, facts: { itemId: 909 } }), null);
  assert.equal(project({ ...loot, facts: { itemId: 0, amount: 2 } }), null);
});
test('account-scoped incremental ledger query pages oldest unseen events, never latest-window truncation', async () => {
  const statements = [];
  const data = [hit(11), hit(12), hit(13)];
  const sql = async q => {
    statements.push(q);
    const after = Number(q.match(/e.event_id > (\d+)/)?.[1] ?? 0);
    return data.filter(e => e.eventId > after).slice(0, 2).map(row).join('\n');
  };
  const first = await gameplay.readPlayerCombatEvents(sql, account, 10, 2, nativeLifeEventLine);
  assert.deepEqual(first.events.map(e => e.eventId), [11,12]);
  const next = await gameplay.readPlayerCombatEvents(sql, account, first.cursor, 2, nativeLifeEventLine);
  assert.deepEqual(next.events.map(e => e.eventId), [13]);
  assert.match(statements[0], /ch.account_id=2000163/);
  assert.match(statements[0], /s.account_id=ch.account_id/);
  assert.match(statements[0], /e.char_id=150105/);
  assert.match(statements[0], /ORDER BY e.event_id ASC LIMIT 2/);
  assert.doesNotMatch(statements[0], /'MONSTER_TARGET'|'MONSTER_ATTACK'/);
});
test('initial snapshot reorders by ID, malformed facts consume cursor, zero cursor stays incremental', async () => {
  const initial = await gameplay.readPlayerCombatEvents(async () => [row(hit(3)),row(hit(2))].join('\n'), account, null, 100, nativeLifeEventLine);
  assert.equal(initial.reset, true);
  assert.deepEqual(initial.events.map(e => e.eventId), [2,3]);
  const bad = { ...hit(4), facts: { ...hit(4).facts, damage: -1 } };
  const delta = await gameplay.readPlayerCombatEvents(async () => row(bad), account, 0, 100, nativeLifeEventLine);
  assert.equal(delta.reset, false);
  assert.equal(delta.cursor, 4);
  assert.deepEqual(delta.events, []);
  let called = false;
  const invalid = await gameplay.readPlayerCombatEvents(async () => { called = true; }, {accountId:0}, 0, 100, nativeLifeEventLine);
  assert.equal(called, false);
  assert.equal(invalid.available, false);
});

const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
function extract(name) {
  const start = app.indexOf('function ' + name + '(');
  assert.ok(start >= 0, name);
  const open = app.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < app.length; i++) {
    if(app[i] === '{') depth++;
    if(app[i] === '}' && --depth === 0) return app.slice(start, i+1);
  }
  throw Error('Unclosed function ' + name);
}
test('same authoritative ID renders once; same timestamp/damage with different IDs both remain', () => {
  const rows = [];
  const log = { append: r => rows.push(r), get childElementCount() {return rows.length;},
    get firstElementChild() {return {remove() { rows.shift(); }};}, scrollTop:0, scrollHeight:10 };
  const context = { nativeCombatEventId:0, eventLines:[], lastEventAt:0,
    $: id => id === '#log' ? log : {textContent:''}, performance:{now:()=>1},
    eventNode:(line,at)=>({line,at}), shouldRenderPlayerLog:()=>true,
    renderEventDelta:()=>{ rows.length=0; }, playInterfaceEventSound:()=>{},
    requestAnimationFrame: f=>f(), presentCombatEvent:()=>{} };
  vm.createContext(context);
  vm.runInContext(extract('renderNativeCombatDelta'),context);
  context.renderNativeCombatDelta([project(hit(12)),project(hit(11)),project(hit(12))],false);
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(r=>r.at),[at,at]);
  context.renderNativeCombatDelta([project(hit(11)),project(hit(12))],false);
  assert.equal(rows.length,2);
  context.renderNativeCombatDelta([project(hit(13))],false);
  assert.equal(rows.length,3);
  context.renderNativeCombatDelta([project(hit(11))],true);
  assert.equal(rows.length,1);
});
test('legacy Player Log hides target/retry lines but preserves actual hit, kill and loot', () => {
  const context={};
  vm.createContext(context);
  vm.runInContext(extract('damageEvent')+'\n'+extract('shouldRenderPlayerLog'),context);
  for(const line of ['You are now attacking Monster Poring (999)','You attack Monster Poring (999)',
    'Can\'t reach or damage target','Dropping target Monster Poring','Routing towards Monster Poring'])
    assert.equal(context.shouldRenderPlayerLog(line),false,line);
  for(const e of [project(hit(11)),project({...hit(12),eventType:'MONSTER_KILL'}),
    project({...hit(13),eventType:'LOOT_ACQUIRED',facts:{itemId:909,amount:1}})])
    assert.equal(context.shouldRenderPlayerLog(e.line),true);
});
