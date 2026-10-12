import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dashboardPath = path.join(root, 'ops/ro-stack/dashboard.mjs');
const sequencePath = path.join(
  root,
  'ops/ro-stack/persistent-agent/quest-sequences/novice-onboarding.json',
);
const allowlistPath = path.join(
  root,
  'ops/ro-stack/persistent-agent/quest-content/novice-onboarding.allowlists.json',
);
const source = fs.readFileSync(dashboardPath, 'utf8');
const sequence = JSON.parse(fs.readFileSync(sequencePath, 'utf8'));
const allowlist = JSON.parse(fs.readFileSync(allowlistPath, 'utf8'));

assert.match(source, /noviceOnboardingSequencePath/);
assert.match(source, /noviceOnboardingAllowlistPath/);
assert.match(source, /function noviceOnboardingPayload/);
assert.match(source, /rAthenaNpcNamePattern = \/\^\[\\p\{L\}\\p\{N\}_# \]\{1,31\}\$\/u/);
assert.match(source, /'FARM_UNTIL'/);
assert.match(source, /expectedDestinationMap/);
assert.match(source, /action: 'start_quest_sequence'/);
assert.match(source, /sequenceId: payload\.sequenceId/);
assert.equal(sequence.sequenceId, 'novice_onboarding');
assert.equal(sequence.taskId, 7100001);
assert.equal(sequence.enabled, true);
assert.equal(sequence.engineStatus, 'READY');
assert.ok(sequence.steps.some((step) => step.type === 'FARM_UNTIL'));
assert.ok(sequence.steps.some((step) => step.expectedDestinationMap));
const npcNamePattern = /^[\p{L}\p{N}_# ]{1,31}$/u;
assert.ok(
  sequence.steps
    .filter((step) => step.npcName)
    .every((step) => npcNamePattern.test(step.npcName)),
  'novice NPC payload contains an unsupported name',
);
assert.ok(allowlist.env.PERSISTENT_AGENT_QUEST_TASKS.includes(sequence.taskId));
assert.ok(allowlist.env.PERSISTENT_AGENT_QUEST_SEQUENCES.includes(sequence.sequenceId));

console.log('DASHBOARD_NOVICE_LOADER_PASS');
