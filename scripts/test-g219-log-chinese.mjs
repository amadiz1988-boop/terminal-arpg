import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {NATIVE_COMBAT_EVENT_TYPES, nativeLifeEventLine, coalesceCombatEventLines, coalesceCombatEvents} from '../ops/ro-stack/web-observation.mjs';
import {SERVICE_ENTRY_MESSAGES} from '../ops/ro-stack/dashboard/service-entry-messages.mjs';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const source = read('ops/ro-stack/dashboard/app.js');
function extract(name) {
  const start = source.indexOf(`function ${name}(`), open = source.indexOf('{', start);
  assert.ok(start >= 0, name);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw Error('Unclosed ' + name);
}
const legacy = /OpenKore|You (?:attack|are now|have|use)|Target Monster|\bdied\b|\bkill\b|Dmg:|Item added to inventory|Map Change:|Fly Wing relocated|NPC Interaction:|Server Agent session/i;
const event = eventType => ({eventType, map:'prt_fild08', mobName:'波利', itemName:'傑勒比結晶',
  facts:{mobId:1002, entityId:4567, damage:42, itemId:909, amount:3, npc:'卡普拉'}});
const context = {names:{}, passiveProcName:() => '', monsterDisplayName:n => n, mapDisplayLabel:n => n};
vm.createContext(context);
vm.runInContext(['damageEvent','shouldRenderPlayerLog','eventClass','localize','monsterNameFromLine'].map(extract).join('\n'), context);
const adapter = {};
vm.runInNewContext(read('ops/ro-stack/dashboard/poc/minimap-live-combat/readonly-live-adapter.js').replace(/^import .*;\n/gm, ''), adapter);
for (const type of NATIVE_COMBAT_EVENT_TYPES) test(type + ' emits Chinese with no legacy English grammar', () => {
  for (const sample of [event(type), {...event(type), mobName:undefined, itemName:undefined}]) {
    const line = nativeLifeEventLine(sample);
    assert.ok(line, type); assert.match(line, /[\u3400-\u9fff]/u); assert.doesNotMatch(line, legacy);
    assert.doesNotMatch(context.localize(line), legacy);
  }
});
test('Chinese HIT retains exact target identity, damage floats, class and log visibility', () => {
  const line = nativeLifeEventLine(event('MONSTER_HIT')), damage = context.damageEvent(line);
  assert.equal(damage.target, '波利:4567'); assert.equal(damage.total, 42);
  assert.equal(context.eventClass(line), 'hit'); assert.equal(context.shouldRenderPlayerLog(line), true);
  assert.equal(context.shouldRenderPlayerLog(nativeLifeEventLine(event('MONSTER_TARGET'))), false);
  assert.equal(context.shouldRenderPlayerLog(nativeLifeEventLine(event('MONSTER_ATTACK'))), false);
  assert.equal(context.shouldRenderPlayerLog('攻擊 波利 (4567) 造成 0 傷害'), false);
  assert.equal(context.monsterNameFromLine('擊倒 波利 (4567)', ' died'), '波利');
  assert.equal(context.eventClass('擊倒 波利 (4567)'), 'hurt');
});
test('Chinese minimap TARGET, ATTACK, HIT, KILL, LOOT and MAP_CHANGE preserve native identity', () => {
  for (const [type, expected] of [['MONSTER_TARGET','TARGET'],['MONSTER_ATTACK','ATTACK'],['MONSTER_HIT','HIT'],
    ['MONSTER_KILL','KILL'],['LOOT_ACQUIRED','LOOT'],['MAP_CHANGED','MAP_CHANGE']]) {
    const row = adapter.minimapLiveReadonlyAdapter.normalizeCombatLine(nativeLifeEventLine(event(type)), 'fixture', 1);
    assert.equal(row.type, expected);
    if (['TARGET','ATTACK','HIT','KILL'].includes(expected)) { assert.equal(row.targetId, '4567'); assert.equal(row.targetName, '波利'); }
    if (expected === 'HIT') assert.equal(row.damage, 42);
    if (expected === 'MAP_CHANGE') assert.equal(row.map, 'prt_fild08');
  }
});
test('Chinese statistics and coalescing preserve repeated hit and loot totals', () => {
  const lines = ['MONSTER_HIT','MONSTER_HIT','MONSTER_KILL','LOOT_ACQUIRED','LOOT_ACQUIRED'].map(t => nativeLifeEventLine(event(t)));
  const merged = coalesceCombatEventLines(lines);
  assert.equal(merged.filter(l => l.startsWith('攻擊 ')).length, 2);
  assert.ok(merged.includes('拾取 傑勒比結晶 (909) × 6'));
  const delta = coalesceCombatEvents(merged);
  assert.equal(delta.damageTotal, 84); assert.equal(delta.kills, 1); assert.equal(delta.lootSummary['傑勒比結晶'], 6);
});
test('historical English records render as Chinese while retaining damage parsing', () => {
  for (const line of ['You are now attacking Monster 波利 (4567)', 'You attack Monster 波利 (4567) (Dmg: 42)',
    'Target Monster 波利 (4567) died', 'You have died', 'Item added to inventory: 傑勒比結晶 (909) x 2',
    'Map Change: prt_fild08', 'Map Change: prt_fild08.gat (10, 20)', 'NPC Interaction: 卡普拉',
    'NPC Interaction: 卡普拉 (cancelled)', 'Fly Wing relocated', 'Server Agent session started', 'Server Agent session ended'])
    assert.doesNotMatch(context.localize(line), legacy);
  assert.equal(context.damageEvent('You attack Monster 波利 (4567) (Dmg: 21*2)').total, 42);
  assert.equal(context.damageEvent('攻擊 波利 (4567) 造成 21*2 傷害').total, 42);
  assert.equal(context.damageEvent('攻擊 波利 (4567) 造成 42! 傷害').critical, true);
  assert.equal(context.damageEvent('攻擊 波利 (4567) 造成 Miss 傷害').miss, true);
});
test('service entry messages keep internal ownership codes out of player text', () => {
  for (const message of Object.values(SERVICE_ENTRY_MESSAGES)) assert.doesNotMatch(message, legacy);
  assert.match(SERVICE_ENTRY_MESSAGES.active_openkore, /[\u3400-\u9fff]/u);
});
