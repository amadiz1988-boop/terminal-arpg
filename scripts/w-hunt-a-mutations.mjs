// G8L-211 W-HUNT-a mutation run: each key line is broken on its own and the W-HUNT-a tests must fail (0 survivors).
// It edits the checkout in place and restores every file, so run it only in an isolated scratch source copy:
//   node --max-old-space-size=2048 scripts/w-hunt-a-mutations.mjs
// Not part of any npm test list (a test run must never edit sources).
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const TESTS = ['capability-cache', 'admission', 'receipt', 'closure', 'film'].map(name => `scripts/test-w-hunt-a-${name}.mjs`);
const CACHE = 'ops/ro-stack/session-capability-cache.mjs', ADMIT = 'ops/ro-stack/command-admission.mjs';
const PUSH = 'ops/ro-stack/command-result-push.mjs', BUS = 'ops/ro-stack/dashboard/state-delta-commands.js';
const APP = 'ops/ro-stack/dashboard/app.js', DASH = 'ops/ro-stack/dashboard.mjs', TABLE = 'ops/ro-stack/command-table.mjs';
const GATE = 'ops/ro-stack/command-gate.mjs';
const m = (id, file, from, to, why) => ({ id, file, from, to, why });
export const MUTANTS = [
  m('C1', CACHE, 'entry.ownershipState === SERVER_AGENT ? entry.controlOwner', 'true ? entry.controlOwner', 'owner alone makes SERVER_AGENT'),
  m('C2', CACHE, "patch.controlOwner = null; patch.ownershipState = null; patch.resident = false;", 'patch.resident = false;', 'released keeps the controller'),
  m('C3', CACHE, 'while (entries.size > limit)', 'while (false)', 'unbounded cache'),
  m('C4', CACHE, "rollout_disabled', ...pushed });", "rollout_disabled' });", 'a push during the load is lost'),
  m('C5', CACHE, 'entry && entry.accountId === Number(account?.accountId)', 'entry', 'another account reads the entry'),
  m('C6', CACHE, "if (!entry && !pending) return;", "if (!entry && !pending) return; if (!entry) return;", 'push during load ignored'),
  m('A1', ADMIT, "if (!capability) throw refuse(503, 'PLAYER_STATE_UNAVAILABLE', 'refused');", '', 'unknown character admitted'),
  m('A2', ADMIT, "if (capability.controller !== SERVER_AGENT) throw refuse(409, 'SERVER_AGENT_REQUIRED', 'refused');", '', 'non SERVER_AGENT admitted'),
  m('A3', ADMIT, "if (!capability.rolloutAllowed) throw", 'if (false) throw', 'rollout ignored'),
  m('A4', ADMIT, "payload = { targetMap: mapId, kind: 'farm', anchorX: 0, anchorY: 0, intentVersion: INTENT_VERSION,", "payload = { targetMap: mapId, kind: 'farm', anchorX: 0, anchorY: 0, intentVersion: INTENT_VERSION, farmRules: {},", 'v2 farm carries farmRules'),
  m('A5', ADMIT, "payload = { intentVersion: INTENT_VERSION, farmProfile: await farmProfile(account) };", 'payload = { intentVersion: INTENT_VERSION };', 'hunt without the farm profile'),
  m('A6', ADMIT, 'export const INTENT_VERSION = 2;', 'export const INTENT_VERSION = 1;', 'v1 again (I-75)'),
  m('A7', ADMIT, 'if (preserveTrip && mapId !== HUB_MAP)', 'if (false)', 'preserveTrip off the hub'),
  m('A8', ADMIT, "if (!mapRow('farm', mapId)) throw", 'if (false) throw', 'unknown farm map admitted'),
  m('A9', ADMIT, 'export const UNCOMPARED_REVISION = 0;', 'export const UNCOMPARED_REVISION = 1;', 'a revision Native does not compare'),
  m('A10', ADMIT, 'const { targetMap: _map, ...profile } = rules ?? {};', 'const profile = { ...rules };', 'the profile carries the map'),
  m('A11', ADMIT, "if (!COMMAND_ID.test(id)) throw", 'if (false) throw', 'any command id'),
  m('A12', ADMIT, "...(preserveTrip ? { preserveTrip: true } : {})", '', 'World Tree return loses preserveTrip'),
  m('D1', DASH, "  'hunt', // G8L-211 W-HUNT-a", "  // G8L-211 W-HUNT-a", 'hunt skips the shared rollout gate (emergency disable missed)'),
  m('D2', DASH, "      if (capability?.controller !== OPENKORE_OWNER)\n        return json(response, 202, await commandAdmission.admitCommandRow(commandRow('hunt.target')", "      if (capability?.controller === SERVER_AGENT_OWNER)\n        return json(response, 202, await commandAdmission.admitCommandRow(commandRow('hunt.target')", 'unknown character takes the legacy grind-target'),
  m('D3', DASH, ".controller === OPENKORE_OWNER && runtimeMode === 'isolated-test'", ".controller !== SERVER_AGENT_OWNER && runtimeMode === 'isolated-test'", 'unknown character takes the isolated refusal'),
  m('D4', DASH, 'sessionCapabilities.accept(event)', 'void event', 'pushes never reach the cache'),
  m('T1', TABLE, "'native', 'hunt', 'F110'", "'native', 'start_farm', 'F110'", 'farm.start row names start_farm'),
  m('T2', TABLE, "'/api/grind-target', null, 'native', 'world_map_teleport'", "'/api/grind-target', null, 'native', 'prepare_farm_switch'", 'hunt.target row names prepare_farm_switch'),
  m('G1', GATE, "  'farm.stop': ['configure_supply_policy']", "  'hunt.target': ['start_farm', 'stop_farm'], 'farm.stop': ['configure_supply_policy']", 'old coordinator fan-out back'),
  m('R1', PUSH, 'receipt = Object.keys(kept).length ? kept : null;', '', 'the whole result_json leaves'),
  m('R2', PUSH, "stage = receipt.stage === 'travel' ? 'travel' : null;", "stage = receipt.stage ?? null;", 'any stage is a film signal'),
  m('R3', PUSH, ' WHEN ${JOURNEY_RECEIPT_SQL} THEN ${JOURNEY_RECEIPT_OBJECT}', '', 'SQL drops the journey receipt'),
  m('R4', PUSH, "export const isJourneyReceiptRow = (row) => row?.action === 'hunt' ||", "export const isJourneyReceiptRow = (row) => row?.action === 'hunt' || row?.action === 'world_map_teleport' ||", 'town and v1 get a receipt'),
  m('B1', BUS, 'const incoming = routeReceipt(identified) ? asProgress(identified) : identified;', 'const incoming = identified;', 'route receipt closes the wait'),
  m('B2', BUS, "row.reasonCode !== 'NEXT_DESTINATION_UNCHANGED' && journey(row)", 'journey(row)', 'UNCHANGED waits forever'),
  m('B3', BUS, "const {routed: _routed, routeReason: _reason, ...known} = current?.charId === row.charId ? current : {};", 'const known = current?.charId === row.charId ? current : {};', 'the final row keeps routed'),
  m('B4', BUS, "row?.status === 'CONFIRMED' && row.reasonCode !== 'NEXT_DESTINATION_UNCHANGED' && journey(row)", "row?.status !== 'REJECTED' && row.reasonCode !== 'NEXT_DESTINATION_UNCHANGED' && journey(row)", 'the 202 view counts as routed'),
  m('F1', APP, "if (row?.stage === 'travel' && !film)", 'if (!film)', 'film on any pushed row'),
  m('F2', APP, 'if (bus.isTerminal(row)) return;', '', 'film after the command is final'),
  m('F3', APP, "unchanged(row) || row?.status === 'CONFIRMED' && Number.isSafeInteger(row.closedThrough)", "row?.status === 'CONFIRMED' && Number.isSafeInteger(row.closedThrough)", 'UNCHANGED never ends the page wait'),
  m('F4', APP, "const key = routed?.routeReason === 'NEXT_DESTINATION_SET'", 'const key = false', 'next destination text lost'),
  m('F5', APP, "if (row?.routed && !routed) { routed = true; onRoute(row); }", '', 'route text never shown'),
  m('RV1', DASH, '  farmRules.supplyNpcName = services.shopNpcName;', '  farmRules.supplyNpcNameX = services.shopNpcName;', 'review: unknown start_farm key in the real builder'),
  m('RV2', CACHE, '        if (event.f.own !== undefined) patch.ownershipState = text(event.f.own);', '', 'review: ownership patch lost'),
  m('RV3', DASH, "      return json(response, 202, await commandAdmission.admitCommandRow(commandRow('farm.start'), account, body));\n    }", "      if ((await readCharacterControllerStatus(account, Number(account.characterId), {})).controller === SERVER_AGENT_OWNER) throw new HttpError(503, 'PLAYER_STATE_UNAVAILABLE', 0, 'PLAYER_STATE_UNAVAILABLE', 'refused');\n      return json(response, 202, await commandAdmission.admitCommandRow(commandRow('farm.start'), account, body));\n    }", 'review: a stale OPENKORE start reads the controller again'),
  m('N1', DASH, 'farmRules.supplyServiceRoute = services.shopServiceRoute;', "farmRules.supplyServiceRoute = 'g8l_hub';", 'real builder emits the wrong Native route type'),
  m('N2', ADMIT, "row.id === 'travel.town' ? currentRevision(account) : UNCOMPARED_REVISION", 'UNCOMPARED_REVISION', 'town fixed revision zero'),
  m('N3', ADMIT, 'if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)', 'if (false)', 'missing town revision admitted'),
  m('N4', DASH, 'stateSseBroker.relay?.healthy ? stateSseBroker.live.mirror(Number(account.characterId))?.f?.rev : null', '0', 'dashboard town revision wiring is constant'),
  m('N5', DASH, 'stateSseBroker.relay?.healthy ? stateSseBroker.live.mirror(Number(account.characterId))?.f?.rev : null', 'stateSseBroker.live.mirror(Number(account.characterId))?.f?.rev', 'down relay donates stale revision'),
  m('N6', 'scripts/lib/w2-refused-codes.mjs', '...commandAdmissionSites()', '', 'new module disappears from refusal scan'),
  m('N7', 'ops/ro-stack/dashboard/reason-text.json', '"invalid_destination":', '"fix1_removed_destination":', 'new refusal has no single-table sentence'),
];

const runTests = () => spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-reporter=tap', '--test-concurrency=1', '--test-timeout=60000', ...TESTS], { encoding: 'utf8', timeout: 300000 });
const control = runTests();
if (control.error || control.status !== 0 || !/^# fail 0$/m.test(control.stdout)) {
  console.error(`CONTROL_FAILED ${control.error ?? ''}\n${control.stdout}\n${control.stderr}`);
  process.exit(2);
}
console.log('CONTROL PASS ' + (control.stdout.match(/^# (tests|pass|fail) \d+$/gm) ?? []).join(' '));
const only = process.argv.slice(2);
const selected = MUTANTS.filter(entry => !only.length || only.includes(entry.id));
if (!selected.length || only.some(id => !selected.some(entry => entry.id === id))) throw new Error('UNKNOWN_MUTANT');
const survivors = [];
for (const mutant of selected) {
  const original = readFileSync(mutant.file, 'utf8');
  const from = original.includes(mutant.from) ? mutant.from : mutant.from.replace(/\n/g, '\r\n');
  if (original.split(from).length !== 2) { console.log(`${mutant.id} NOT_APPLICABLE (${original.split(from).length - 1} matches) ${mutant.file}`); survivors.push(mutant.id); continue; }
  writeFileSync(mutant.file, original.replace(from, from.includes('\r\n') ? mutant.to.replace(/\n/g, '\r\n') : mutant.to));
  try {
    const run = runTests();
    // A kill is a TAP assertion failure (`code: 'ERR_ASSERTION'`). A mutant that does not parse,
    // cannot be loaded, or times the runner out is not a kill (Stryker: compile/runtime error and
    // timeout are not "killed"). Read those off the TAP diagnostic lines: a failing match prints
    // the whole dashboard as bare lines, and that file contains `instanceof SyntaxError` as
    // ordinary source. A load failure is a `# SyntaxError:` comment; a timeout names
    // `testTimeoutFailure` as its failureType. The same words appended as their own line (the
    // reporter self-test) count too.
    const ownLine = /^# (SyntaxError|ERR_MODULE_NOT_FOUND)|^(testTimeoutFailure|SyntaxError: |ERR_MODULE_NOT_FOUND)/;
    const diagnostics = run.stdout.split('\n').filter(line => /^ {2}(failureType|error|code|name): /.test(line) || ownLine.test(line)).join('\n');
    const failed = !run.error && run.status === 1 && /^# fail [1-9]\d*$/m.test(run.stdout) &&
      /^ {2}code: 'ERR_ASSERTION'$/m.test(diagnostics) && !/testTimeoutFailure|SyntaxError|ERR_MODULE_NOT_FOUND/.test(diagnostics);
    console.log(`${mutant.id} ${failed ? 'KILLED' : run.error || run.status ? 'INVALID' : 'SURVIVED'} ${mutant.why}`);
    for (const line of run.stdout.split('\n').filter(line => /^not ok\b/.test(line))) console.log('  ' + line);
    if (!failed) { survivors.push(mutant.id); console.log(`${run.error ?? ''}\n${run.stdout}\n${run.stderr}`); }
  } finally { writeFileSync(mutant.file, original); }
}
console.log(`mutants ${only.length || MUTANTS.length}, survivors ${survivors.length}${survivors.length ? ': ' + survivors.join(',') : ''}`);
process.exitCode = survivors.length ? 1 : 0;
