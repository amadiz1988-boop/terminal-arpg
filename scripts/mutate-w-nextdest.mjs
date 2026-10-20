#!/usr/bin/env node
// G8L-211 W-NEXTDEST mutation runner: every mutant of the production source must make at least one named test FAIL (exit != 0).
//   node --max-old-space-size=2048 scripts/mutate-w-nextdest.mjs [--only <id-prefix>]
// Each mutant edits ONE file in place (bytes preserved, latin1 round trip), runs its tests (60 s cap each) and restores the original bytes in finally.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const T = (name) => `scripts/test-${name}.mjs`;
const ADM = T('w-nextdest-admission'), I59 = T('w-nextdest-no-i59'), RCPT = T('w-nextdest-receipt'), RSN = T('w-nextdest-reasons'), FRONT = T('w-nextdest-front');
const D = 'ops/ro-stack/dashboard.mjs', ND = 'ops/ro-stack/dashboard/next-destination.mjs', CRP = 'ops/ro-stack/command-result-push.mjs';
const SD = 'ops/ro-stack/dashboard/state-delta.js', UI = 'ops/ro-stack/dashboard/next-destination-ui.js', APP = 'ops/ro-stack/dashboard/app.js';
const TRM = 'ops/ro-stack/dashboard/teleport-reason-messages.mjs', W2 = 'scripts/lib/w2-refused-codes.mjs';
const REACH = T('w2-fix21-refused-codes-reach');

// [id, file, find, replace, tests]
const mutants = [
  ['d1-flag-ignored', D, 'if (!nativeNextDestEnabled || body.preservePendingTeleport === true) return null;', 'if (body.preservePendingTeleport === true) return null;', [ADM]],
  ['d2-preserve-ignored', D, 'if (!nativeNextDestEnabled || body.preservePendingTeleport === true) return null;', 'if (!nativeNextDestEnabled) return null;', [ADM]],
  ['d3-legacy-not-returned', D, "if (route === 'legacy') return null;", "if (route === 'never') return null;", [ADM]],
  ['d4-revision-unchecked', D, "if (route === 'unavailable' || !Number.isSafeInteger(mirror?.rev)) throw", "if (route === 'unavailable') throw", [ADM]],
  ['d4b-unavailable-guessed', D, "if (route === 'unavailable' || !Number.isSafeInteger(mirror?.rev)) throw", "if (route === 'unavailable' && mirror) throw", [ADM]],
  ['d5-controller-read-added', D, 'const route = nativeTravelRoute({ kind, mapId: map, mirror, owner: SERVER_AGENT_OWNER });', 'const route = (await readCharacterControllerStatus(account, charId), nativeTravelRoute({ kind, mapId: map, mirror, owner: SERVER_AGENT_OWNER }));', [ADM]],
  ['d6-coordinators-not-cancelled', D, 'void farmOperations.cancel(charId, async () => {', 'void (async () => {', [ADM]],
  ['d7-durable-record-kept', D, '      await clearPersistedRelocation(account);\n    }).catch(() => {});', '    }).catch(() => {});', [ADM]],
  ['d8-request-id-dropped', D, "commandId: teleportStepCommandId(requestId, 'teleport') },\n      nativeTravelPayload", "commandId: undefined },\n      nativeTravelPayload", [ADM]],
  ['d9-revision-zero', D, "expectedRevision: mirror.rev, commandId: teleportStepCommandId(requestId, 'teleport') }", "expectedRevision: 0, commandId: teleportStepCommandId(requestId, 'teleport') }", [ADM]],
  ['d10-switch-not-told', D, "nativeNextDestination: nativeNextDestEnabled }", "nativeNextDestination: false }", [ADM]],
  ['d11-farm-route-after-read', D, "const nativeDecided = await admitNativeDecidedTravel(account, body.mapId, 'farm', body);\n      if (nativeDecided) return json(response, 202, nativeDecided);\n      const controllerStatus", "const controllerStatus", [ADM], { requires: 'order' }],
  ['d12-reason-name', D, "kind === 'farm' ? NEXT_DEST_FARM_REASON : 'WORLD_MAP_TELEPORT_QUEUED'", "kind === 'farm' ? 'WORLD_MAP_SUPPLY_QUEUED' : 'WORLD_MAP_TELEPORT_QUEUED'", [ADM, FRONT]],
  ['d13-destination-unchecked', D, "if (!row || row.kind !== kind || !(kind === 'farm' ? row.farmSelectionAvailable : row.townTeleportAvailable))\n    throw new HttpError(409, 'WORLD_MAP_DESTINATION_UNAVAILABLE', 0, '', 'refused');\n  const requestId", "const requestId", [ADM], { requires: 'multiline' }],
  ['d14-i59-wait-back', D, "      // G8L-211 W-NEXTDEST: no second wait for a state row that moved on by itself after the stop.", "      if (confirmedRevision !== null && Number.isSafeInteger(current.revision) && current.revision > confirmedRevision) { await awaitLiveRevision(charId, current.revision); live = await readPersistentAgentLiveStatusRow(charId); }\n      // G8L-211 W-NEXTDEST: no second wait for a state row that moved on by itself after the stop.", [I59]],
  ['d15-503-code-hidden', D, " || code === 'PLAYER_STATE_UNAVAILABLE');", ');', [REACH]],
  ['n1-supply-phase-dropped', ND, "const JOURNEY_PHASES = new Set(['SUPPLY', ", "const JOURNEY_PHASES = new Set([", [ADM]],
  ['n2-hub-not-legacy', ND, "if (kind === 'town' && mapId === HUB_MAP) return 'legacy';", "", [ADM]],
  ['n3-retry-without-mode', ND, "if (RETRY_PHASES.has(mirror.phase) && mirror.mode === 'AUTO_FARM') return 'native';", "if (RETRY_PHASES.has(mirror.phase)) return 'native';", [ADM]],
  ['n4-farming-is-native', ND, "const JOURNEY_PHASES = new Set(['SUPPLY', ", "const JOURNEY_PHASES = new Set(['AUTO_FARM', 'SUPPLY', ", [ADM]],
  ['n5-owner-unchecked', ND, "if (mirror.owner !== owner || mirror.own !== owner) return 'legacy';", "", [ADM]],
  ['n6-intent-version-missing', ND, 'anchorY: row?.landing?.y ?? 0, intentVersion: NEXT_DEST_INTENT_VERSION }', 'anchorY: row?.landing?.y ?? 0 }', [ADM]],
  ['n7-landing-ignored', ND, 'anchorX: row?.landing?.x ?? 0, anchorY: row?.landing?.y ?? 0,', 'anchorX: 0, anchorY: 0,', [ADM]],
  ['n8-town-needs-no-mirror-guessed', ND, "return kind === 'farm' ? 'unavailable' : 'legacy';", "return 'native';", [ADM]],
  ['r1-teleport-not-a-receipt-action', CRP, "...Object.keys(RECEIPT_PICK_KEYS), ...GACHA_ACTIONS,", "...GACHA_ACTIONS,", [RCPT]],
  ['r2-pick-not-applied', CRP, "if (pick) {", "if (false) {", [RCPT]],
  ['r3-sql-branch-missing', CRP, "${picked.map(pick).join('')} WHEN", " WHEN", [RCPT]],
  ['r4-raw-column-selected', CRP, "!omitted.includes(action) && !picked.includes(action));", "!omitted.includes(action));", [RCPT]],
  ['r6-validity-as-and', CRP, "THEN CASE WHEN JSON_VALID(c.result_json) THEN CASE WHEN JSON_EXTRACT(c.result_json,'$.${RECEIPT_PICK_KEYS[action][0]}') IS NOT NULL THEN JSON_OBJECT(", "THEN CASE WHEN JSON_VALID(c.result_json) AND JSON_EXTRACT(c.result_json,'$.${RECEIPT_PICK_KEYS[action][0]}') IS NOT NULL THEN JSON_OBJECT(", [RCPT]],
  ['r5-pick-key-dropped', CRP, "world_map_teleport: Object.freeze(['nextMap', 'prevMap'])", "world_map_teleport: Object.freeze(['nextMap'])", [RCPT]],
  ['s1-dest-not-projected', SD, "if (f.dest !== undefined) derived.nextDestination = f.dest;", "", [FRONT]],
  ['s2-dest-null-ignored', SD, "'mapFieldError', 'nextDestination']);", "'mapFieldError']);", [FRONT]],
  ['u1-by-ignored', UI, "dest && dest.by === 'player' &&", "dest &&", [FRONT]],
  ['u2-deadline-always', UI, "(predicted ? null : ARRIVAL_DEADLINE_MS)", "ARRIVAL_DEADLINE_MS", [FRONT]],
  ['p1-flag-ignored', UI, "availability?.nativeNextDestination === true && supplying(state)", "supplying(state)", [FRONT]],
  ['l1-lost-post-no-closer', UI, "(predicted ? { reason: 'WORLD_MAP_NEXT_DESTINATION_QUEUED' } : arrivalPromise.then", "(false ? { reason: 'WORLD_MAP_NEXT_DESTINATION_QUEUED' } : arrivalPromise.then", [FRONT]],
  ['c1-sentence-for-any-confirmed', UI, "if (SET_REASONS.has(row.reasonCode)) show(", "if (true) show(", [FRONT]],
  ['u3-accepted-any', UI, "result?.reason === 'WORLD_MAP_NEXT_DESTINATION_QUEUED'", "Boolean(result?.reason)", [FRONT]],
  ['u4-rejected-swallowed', UI, "throw Object.assign(new Error(row.reasonCode || 'WORLD_MAP_TELEPORT_REJECTED'), { code: row.reasonCode || null });", "return row;", [FRONT]],
  ['u5-stage-not-appended', UI, "return text ? `${base}　${text}` : base;", "return base;", [FRONT]],
  ['u6-code-leaks', UI, "return hasHan(name) ? name : '指定的地圖';", "return name ?? map;", [FRONT]],
  ['u7-wait-not-aborted', UI, "arrivalWait.abort();", "", [FRONT]],
  ['u8-farming-is-supply', UI, "const SUPPLY_PHASES = new Set(['SUPPLY', ", "const SUPPLY_PHASES = new Set(['AUTO_FARM', 'SUPPLY', ", [FRONT]],
  ['u9-film-not-skipped', UI, "presentation.preflightRejected();", "", [FRONT]],
  ['u10-supply-required-text', UI, "SUPPLY_REQUIRED: '現在需要先補給，請再按一次傳送。'", "SUPPLY_REQUIRED_X: '現在需要先補給，請再按一次傳送。'", [RSN]],
  ['a1-finish-press-missing', APP, "if (await globalThis.NextDestinationUi.finishPress({result,", "if (await Promise.resolve(false) && ({result,", [FRONT]],
  ['a2-wait-not-abortable', APP, "AbortSignal.any([travelSignal, arrivalWait.signal])", "travelSignal", [FRONT]],
  ['a3-deadline-fixed', APP, "globalThis.NextDestinationUi.arrivalDeadline(predicts), {commandId, charId}", "30000, {commandId, charId}", [FRONT]],
  ['a6-lost-post-waits-for-arrival', APP, "return globalThis.NextDestinationUi.afterLostPost(predicts, arrivalPromise);", "return arrivalPromise.then(arrival => ({arrival}));", [FRONT]],
  ['a4-stage-plain', APP, "globalThis.NextDestinationUi?.stageText(stageBase, live, mapDisplayName) ?? stageBase", "stageBase", [FRONT]],
  ['a5-town-confirm-plain', APP, "globalThis.NextDestinationUi.predicts(lastState, farmMapAvailabilityData) ? globalThis.NextDestinationUi.townConfirmText(town.name ?? town.map) :", "", [FRONT]],
  ['t1-interrupted-text-missing', TRM, "  SUPPLY_INTERRUPTED_BY_TRAVEL: '已前往城鎮，補給已中斷。',\n", "", [RSN]],
  ['t2-journey-ended-text-missing', TRM, "  NEXT_DESTINATION_JOURNEY_ENDED: '補給剛完成，請再按一次傳送。',\n", "", [RSN]],
  ['t3-level-text-missing', TRM, "  FARM_MAP_LEVEL_TOO_LOW:", "  FARM_MAP_LEVEL_TOO_LOW_X:", [RSN]],
  ['w1-scan-not-extended', W2, "  'admitNativeDecidedTravel', // G8L-211 W-NEXTDEST: the Native-decided press (a farm map during a supply journey, a town)\n", "", [RSN]],
];

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
let alive = 0, killed = 0;
for (const [id, file, find, replace, tests] of mutants) {
  if (only && !id.startsWith(only)) continue;
  const path = new URL(`../${file}`, import.meta.url);
  const original = readFileSync(path, 'latin1');
  const toLatin1 = (s) => Buffer.from(s, 'utf8').toString('latin1');
  const pattern = toLatin1(find).split('\n').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\r?\\n');
  const matches = [...original.matchAll(new RegExp(pattern, 'g'))];
  if (matches.length !== 1) { console.log(`MUTANT ${id}: ANCHOR_NOT_FOUND (${matches.length} matches)`); alive += 1; continue; }
  const mutated = original.replace(new RegExp(pattern), () => toLatin1(replace));
  let failedTests = [];
  try {
    writeFileSync(path, mutated, 'latin1');
    for (const test of tests) {
      const isScript = test === RSN;
      const args = ['--max-old-space-size=2048', ...(isScript ? [test] : ['--test', test])];
      const run = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout: 60000 });
      if (run.status !== 0) failedTests.push(test.replace('scripts/test-', ''));
    }
  } finally { writeFileSync(path, original, 'latin1'); }
  if (failedTests.length) { killed += 1; console.log(`MUTANT ${id}: KILLED by ${failedTests.join(',')}`); }
  else { alive += 1; console.log(`MUTANT ${id}: SURVIVED`); }
}
console.log(`MUTATION_RESULT killed=${killed} alive=${alive} total=${killed + alive}`);
process.exit(alive ? 1 : 0);
