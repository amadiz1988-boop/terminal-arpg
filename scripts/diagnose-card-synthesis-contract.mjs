// Source-only component diagnostic. Executes the exact pinned Dashboard card branch,
// imported real validator and existing test fixtures. No Dashboard import/startup or SQL.
import {readFileSync} from 'node:fs';
import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {resolve, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {compileFunction} from 'node:vm';
const webRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const WEB = '78c84b3fdabe1bd0390b5a79ba3f6f86b1840f98', NATIVE = '57a505e5df6ea8ad85b2fc92c14cb066fd3533e9';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const normalize = text => text.replace(/\r\n/g, '\n');
const report = {layer: 'SOURCE_ONLY_WITH_EXISTING_SNAPSHOT_FIXTURES', result: 'INCONCLUSIVE', webPin: WEB, nativePin: NATIVE,
  runtimeStarted: false, productionTouched: false, checks: [], sources: [], limits: 'No auth/ownership/SQL enqueue/CAS/RNG execution/receipt live proof or Browser acceptance.'};
const expect = (condition, name) => { report.checks.push({name, pass: !!condition}); if (!condition) throw Error(name); };
function pinned(root, ref, relative) {
  const expected = execFileSync('git', ['show', ref + ':' + relative], {cwd: root, encoding: 'utf8', maxBuffer: 4000000});
  const actual = normalize(readFileSync(join(root, relative), 'utf8'));
  if (actual !== normalize(expected)) throw Object.assign(Error('SOURCE_MISMATCH:' + relative), {inconclusive: true});
  report.sources.push({root, path: relative, ref, lfSha256: hash(actual)}); return actual;
}
// Only the card command shape is inspected; no general command/AST framework.
function nativeShape(payload, command) {
  const required = command.payload.required, allowed = {...required, ...command.payload.optional};
  const type = (value, kind) => kind === 'string' ? typeof value === 'string' :
    kind === 'integer' ? Number.isSafeInteger(value) :
    kind === 'unsigned_integer' ? Number.isSafeInteger(value) && value >= 0 : false;
  if (Object.keys(payload).some(k => !(k in allowed))) return false;
  for (const [key, rule] of Object.entries(required)) {
    const value = payload[key];
    if (typeof rule === 'string') { if (!type(value, rule)) return false; continue; }
    if (rule.type !== 'array' || !Array.isArray(value) || value.length < rule.minItems || value.length > rule.maxItems) return false;
    const fields = rule.items.required;
    if (value.some(row => !row || Object.keys(row).some(k => !(k in fields)) ||
      Object.entries(fields).some(([k, t]) => !type(row[k], t)))) return false;
  }
  // The exact Native row declares this state range; policy execution remains in the retained Native tests.
  return command.statePrecondition.includes('batchCount 1-50') && payload.batchCount >= 1 && payload.batchCount <= 50;
}
try {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== '--native-root') throw Object.assign(Error('Usage: --native-root <owned Native57a505e root>'), {inconclusive: true});
  const nativeRoot = resolve(args[1]);
  const dashboard = pinned(webRoot, WEB, 'ops/ro-stack/dashboard.mjs');
  pinned(webRoot, WEB, 'ops/ro-stack/dashboard/card-synthesis-contract.mjs');
  const command = JSON.parse(pinned(nativeRoot, NATIVE, 'conf/persistent_agent_commands.json')).commands.find(c => c.action === 'service_card_synthesis');
  const guardPath = 'tools/card-economy/card-synthesis-source-guard.mjs';
  pinned(nativeRoot, NATIVE, guardPath); pinned(nativeRoot, NATIVE, 'src/map/persistent_agent.cpp');
  const marker = "  } else if (action === 'service_card_synthesis') {";
  const start = dashboard.indexOf(marker), end = dashboard.indexOf("  } else if (worldTree.ownsAction(action)) {", start);
  if (start < 0 || end < 0 || dashboard.indexOf(marker, start + 1) !== -1)
    throw Object.assign(Error('SERVER_BRANCH_BOUNDARY_UNRESOLVED'), {inconclusive: true});
  const branch = dashboard.slice(start + marker.length, end);
  report.serverBranch = {path: 'ops/ro-stack/dashboard.mjs', startLine: dashboard.slice(0, start).split('\n').length,
    endLine: dashboard.slice(0, end).split('\n').length, sha256: hash(branch), origin: 'Exact pinned source statements, no replacement payload builder.'};
  const {validateCardSynthesisIntent} = await import(pathToFileURL(join(webRoot, 'ops/ro-stack/dashboard/card-synthesis-contract.mjs')));
  // Dependencies are the actual validator, a fixture snapshot read and the existing HTTP error boundary.
  const factory = compileFunction('return async (account, body) => { let payloadObject;\n' + branch + '\nreturn payloadObject; };',
    ['readCardSynthesisSnapshot', 'validateCardSynthesisIntent', 'HttpError'], {filename: 'pinned-dashboard-card-branch'});
  class FixtureHttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
  const fixtureRun = spawnSync(process.execPath, [join(webRoot, 'scripts/test-card-synthesis-web.mjs'), '--diagnostic-fixture'],
    {cwd: webRoot, encoding: 'utf8', timeout: 10000, maxBuffer: 2000000});
  expect(fixtureRun.status === 0, 'existing fixture export succeeds');
  const fixture = JSON.parse(fixtureRun.stdout);
  expect(fixture.fullSuiteExecuted === false && fixture.cases.length === 7, 'fixture mode skips complete source suite');
  for (const test of fixture.cases) {
    const server = factory(async account => { expect(account.characterId === test.snapshot.charId && account.accountId === test.snapshot.accountId,
      test.name + ' exact fixture identity'); return test.snapshot; }, validateCardSynthesisIntent, FixtureHttpError);
    const payload = await server({characterId: test.snapshot.charId, accountId: test.snapshot.accountId}, test.body);
    expect(nativeShape(payload, command), test.name + ' actual server payload matches Native fields/types/bounds');
    expect(!['action', 'commandId', 'expectedRevision'].some(k => k in payload), test.name + ' server strips envelope');
  }
  const sample = fixture.cases[0], server = factory(async () => sample.snapshot, validateCardSynthesisIntent, FixtureHttpError);
  const missing = {...sample.body}; delete missing.batchCount;
  const negatives = [['missing-batch', missing], ['batch-0', {...sample.body, batchCount: 0}],
    ['batch-51', {...sample.body, batchCount: 51}], ['batch-type', {...sample.body, batchCount: '1'}],
    ['unknown-field', {...sample.body, resultItemId: 1}],
    ['unknown-input-field', {...sample.body, inputs: [{...sample.body.inputs[0], guessedResult: 1}]}]];
  for (const [name, body] of negatives) {
    let rejected = false; try { await server({}, body); } catch (error) { rejected = error.status === 409; }
    expect(rejected, 'actual server rejects ' + name);
  }
  const valid = await server({}, sample.body);
  expect(!nativeShape({...valid, extra: 1}, command), 'Native shape rejects unknown payload field');
  expect(!nativeShape({...valid, batchCount: '1'}, command), 'Native shape rejects wrong field type');
  expect(!nativeShape({...valid, inputs: Array(51).fill(valid.inputs[0])}, command), 'Native shape rejects 51 lines');
  const guard = spawnSync(process.execPath, [join(nativeRoot, guardPath)], {cwd: nativeRoot, encoding: 'utf8', timeout: 10000});
  report.nativeGuard = {path: join(nativeRoot, guardPath), sourceRef: NATIVE, exitCode: guard.status, output: guard.stdout.trim(), stderr: guard.stderr.trim()};
  expect(guard.status === 0 && guard.stdout.includes('CARD_SYNTHESIS_SOURCE_GUARD PASS'), 'existing pinned Native source guard');
  report.result = 'PASS';
} catch (error) { report.result = error.inconclusive ? 'INCONCLUSIVE' : 'FAIL'; report.reason = error.message; }
console.log(JSON.stringify(report, null, 2)); process.exitCode = report.result === 'PASS' ? 0 : report.result === 'INCONCLUSIVE' ? 3 : 1;
