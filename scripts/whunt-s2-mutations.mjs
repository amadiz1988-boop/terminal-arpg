// G8L-211 W-HUNT S2 mutation run: each key line of the stop route is broken on its own and scripts/test-whunt-s2-stop-route.mjs must fail by an assertion.
// S-FENCE / S-MARKER / S-NO-PROTECTION are the evidence for the R15 ruling (g211-whunt-b-plan): what comes back if the shared protection goes.
// It edits the checkout in place and restores every file, so run it only in an isolated scratch source copy:
//   node --max-old-space-size=2048 scripts/whunt-s2-mutations.mjs [ids...]
// Not part of any npm test list (a test run must never edit sources).
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const DASH = 'ops/ro-stack/dashboard.mjs', ADMIT = 'ops/ro-stack/command-admission.mjs', TABLE = 'ops/ro-stack/command-table.mjs';
const STOP_ROW = "commandAdmission.admitCommandRow(commandRow('farm.stop'), account, body)";
const FENCE = `    void withWebTripCancelled(account, charId).catch((error) => {
      if (error?.message !== 'farm_intent_cancelled') console.error('stop marker write failed:', error); // a newer stop owns the marker then
    });
`;
const MARKER = `    await writeJsonAtomic(persistedRelocationPath(account.accountId), {
      cancelled: true, characterId: charId, createdAt: Date.now(),
    });
    return work?.();`;
const QUEUE_STOP = '    return queueOwnershipCommand(account, charId, body, payload);\n  },\n  allocateStat:';
const m = (id, file, from, to, why) => ({ id, file, from, to, why });
export const MUTANTS = [
  m('S-ADMIT', DASH, `      if (body.action === 'stop')\n        return json(response, 202, await ${STOP_ROW});\n`, '', 'the admission call is gone'),
  m('S-WAIT', DASH, '  enqueueStop: (account, charId, body, payload) => {\n', '  enqueueStop: async (account, charId, body, payload) => {\n    await waitForResetCommand(account, charId, farmOperations.activation(charId));\n', 'the wait for start_farm is back'),
  m('S-DRAIN', DASH, `${FENCE}${QUEUE_STOP}`, '    return withWebTripCancelled(account, charId, () => queueOwnershipCommand(account, charId, body, payload));\n  },\n  allocateStat:', 'the stop waits behind a management trip (a Native wait under another name)'),
  m('S-READ', DASH, `      if (body.action === 'stop')\n        return json(response, 202, await ${STOP_ROW});`, `      if (body.action === 'stop') await readCharacterControllerStatus(account, Number(account.characterId), { includeFarmTarget: true });\n      if (body.action === 'stop')\n        return json(response, 202, await ${STOP_ROW});`, 'the controller read is back'),
  m('S-AFTER', DASH, QUEUE_STOP, `    return queueOwnershipCommand(account, charId, body, payload).then(async command => { await getOwnershipStatus(account, charId); return command; });\n  },\n  allocateStat:`, 'a read after the INSERT is back'),
  m('S-FENCE', DASH, FENCE, `    void writeJsonAtomic(persistedRelocationPath(account.accountId), { cancelled: true, characterId: charId, createdAt: Date.now() });\n`, 'R15: marker only, no fence'),
  m('S-MARKER', DASH, MARKER, '    return work?.();', 'R15: fence only, no marker'),
  m('S-NO-PROTECTION', DASH, FENCE, '', 'R15: admission alone, neither fence nor marker'),
  m('S-EARLY', DASH, `      if (body.action === 'stop')\n        return json(response, 202, await ${STOP_ROW});`, `      if (body.action === 'stop') void withWebTripCancelled(account, Number(account.characterId)).catch(() => {});\n      if (body.action === 'stop')\n        return json(response, 202, await ${STOP_ROW});`, 'a refused stop costs the older trip its fence'),
  m('S-REV', ADMIT, "row.id === 'travel.town' ? currentRevision(account) : UNCOMPARED_REVISION", "row.id !== 'farm.start' && row.id !== 'hunt.target' ? currentRevision(account) : UNCOMPARED_REVISION", 'the stop carries a compared revision'),
  m('S-PAYLOAD', ADMIT, "if (row.id === 'farm.stop') payload = {};", "if (row.id === 'farm.stop') payload = { intentVersion: INTENT_VERSION };", 'stop_farm carries a field Native does not expect'),
  m('S-ACTION', ADMIT, "'farm.stop': 'stop_farm'", "'farm.stop': 'cancel_task'", 'the row becomes another action'),
  m('S-CAP', ADMIT, "if (capability.controller !== SERVER_AGENT) throw", 'if (false) throw', 'admission ignores the controller'),
  m('S-STALE', DASH, "      return json(response, 202, await commandAdmission.admitCommandRow(commandRow('farm.start'), account, body));\n    }", "      if ((await readCharacterControllerStatus(account, Number(account.characterId), {})).controller === SERVER_AGENT_OWNER) throw new HttpError(503, 'PLAYER_STATE_UNAVAILABLE', 0, 'PLAYER_STATE_UNAVAILABLE', 'refused');\n      return json(response, 202, await commandAdmission.admitCommandRow(commandRow('farm.start'), account, body));\n    }", 'the start reads the controller again'),
  m('S-ISOLATED', DASH, "? isolatedWorkerLaunchRejection(account) : null;", '? null : null;', 'an unauthorized isolated diagnostic is not refused'),
  m('S-TABLE-W', TABLE, "'F110', 'J3', '11-17', [G, N]", "'F110', 'J3', '11-17', [W, G, N]", 'farm.stop keeps W'),
  m('S-TABLE-R', TABLE, "'F110', 'W-HUNT', '11-06', [G], {", "'F110', 'W-HUNT', '11-06', [R, G], {", 'farm.start keeps R'),
];

const TEST = 'scripts/test-whunt-s2-stop-route.mjs';
const runTests = () => spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-reporter=tap', '--test-timeout=120000', TEST], { encoding: 'utf8', timeout: 300_000 });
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
  writeFileSync(mutant.file, original.replace(from, () => (from.includes('\r\n') ? mutant.to.replace(/\n/g, '\r\n') : mutant.to)));
  try {
    const run = runTests();
    // A kill is an assertion failure; a mutant that does not parse or load is not a kill (same rule as w-hunt-a-mutations.mjs).
    const load = /^# (SyntaxError|ERR_MODULE_NOT_FOUND)|^(SyntaxError: |ERR_MODULE_NOT_FOUND)/m.test(run.stdout);
    const killed = !run.error && run.status === 1 && /^# fail [1-9]\d*$/m.test(run.stdout) && /^ {2}code: 'ERR_ASSERTION'$/m.test(run.stdout) && !load;
    console.log(`${mutant.id} ${killed ? 'KILLED' : run.error || run.status ? 'INVALID' : 'SURVIVED'} ${mutant.why}`);
    for (const line of run.stdout.split('\n').filter(line => /^not ok\b/.test(line))) console.log('  ' + line);
    if (!killed) { survivors.push(mutant.id); console.log(`${run.error ?? ''}\n${run.stdout.slice(0, 2000)}\n${run.stderr.slice(0, 500)}`); }
  } finally { writeFileSync(mutant.file, original); }
}
console.log(`mutants ${selected.length}, survivors ${survivors.length}${survivors.length ? ': ' + survivors.join(',') : ''}`);
process.exitCode = survivors.length ? 1 : 0;
