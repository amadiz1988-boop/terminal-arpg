import assert from 'node:assert/strict';
import {
  createRouteRequirementContext,
  createRouteRequirementContextFromReadModel,
  evaluateRequirement,
  normalizeRequirementPredicates,
  contextStatus,
  REQUIREMENT_STATUS,
} from './canonical-route-requirement-context.mjs';

const fresh = createRouteRequirementContext({
  characterId: 42,
  revision: 9,
  observedAt: '2026-09-22T00:00:00Z',
  freshness: { overall: 'FRESH', domains: {
    quests: 'FRESH', instances: 'FRESH', events: 'FRESH', scriptConditions: 'FRESH',
    items: 'FRESH', zeny: 'FRESH', savePoint: 'FRESH', npcs: 'FRESH',
    character: 'FRESH', position: 'FRESH',
  } },
  quests: { q1: 'COMPLETE' },
  items: { 501: 3 },
  zeny: 5000,
  savePoint: 'prontera',
  npcs: { 'kaf_prontera2': true },
  position: { map: 'prontera', x: 150, y: 33 },
  character: { level: 60, jobLevel: 40, job: '1' },
});

assert.equal(fresh.schemaVersion, 1);
assert.equal(fresh.characterId, 42);
assert.equal(fresh.position.map, 'prontera');
assert.equal(contextStatus(fresh), 'FRESH');
assert.equal(evaluateRequirement({ quest: 'q1' }, fresh).status, REQUIREMENT_STATUS.READY);
assert.equal(evaluateRequirement({ item: '501', itemCount: 2 }, fresh).status, REQUIREMENT_STATUS.READY);
assert.equal(evaluateRequirement({ zeny: 6000 }, fresh).status, REQUIREMENT_STATUS.LOCKED_REQUIREMENT);
assert.equal(evaluateRequirement({ npc: 'missing_npc' }, fresh).status, REQUIREMENT_STATUS.LOCKED_REQUIREMENT);
assert.equal(evaluateRequirement({ scriptCondition: 'QUEST_OR_JOB_SCRIPT' }, fresh).status, REQUIREMENT_STATUS.LOCKED_REQUIREMENT);
assert.deepEqual(normalizeRequirementPredicates({
  scriptCondition: 'QUEST_OR_JOB_SCRIPT',
  authoritativePredicate: { type: 'quest', id: 'q1', state: 'COMPLETE' },
}), { quest: 'q1', questState: 'COMPLETE' });

const stale = createRouteRequirementContext({ freshness: { overall: 'STALE', domains: { quests: 'STALE' } }, quests: { q1: true } });
assert.equal(contextStatus(stale), 'CONTEXT_UNAVAILABLE');
assert.equal(evaluateRequirement({ quest: 'q1' }, stale).status, REQUIREMENT_STATUS.CONTEXT_UNAVAILABLE);

const fromReadModel = createRouteRequirementContextFromReadModel({
  characterId: 7,
  freshness: { overall: 'FRESH', domains: { items: 'FRESH', zeny: 'FRESH', position: 'FRESH', character: 'FRESH', quests: 'FRESH' } },
  liveStatus: { revision: 12, zeny: 900, map: 'payon', x: 161, y: 58 },
  liveCharacter: { baseLevel: 35, jobLevel: 20, classId: 1 },
  liveInventory: { items: [{ item_id: 602, amount: 1 }] },
  liveQuest: { quests: [{ quest_id: 100, state: 2 }] },
});
assert.equal(fromReadModel.items['602'], 1);
assert.equal(fromReadModel.zeny, 900);
assert.equal(fromReadModel.position.map, 'payon');
assert.equal(fromReadModel.quests['100'], 2);

const unknownInventory = createRouteRequirementContext({ freshness: 'UNKNOWN', items: { 602: 1 } });
assert.equal(evaluateRequirement({ item: '602' }, unknownInventory).status, REQUIREMENT_STATUS.CONTEXT_UNAVAILABLE);
assert.equal(evaluateRequirement({ ticket: true }, fresh).status, REQUIREMENT_STATUS.LOCKED_REQUIREMENT);

console.log('CANONICAL_ROUTE_REQUIREMENT_CONTEXT: 14/14 PASS');
