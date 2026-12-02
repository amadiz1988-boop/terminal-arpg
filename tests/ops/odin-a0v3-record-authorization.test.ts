// G7b: deployment authority comes from a hand-entered ruling in the source manifest, and every other
// buildRecord check still fails closed. Each case regenerates into a temp dir; the tracked record's bytes
// (and therefore the helper SHA pin) are never what decides a result here.
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const script = join(repo, 'scripts/build-odin-a0v3-private-asset-record.mjs');
const sourceFile = join(repo, 'docs/project-control/odin-a0v3-private-assets.source.json');
const PENDING = 'Central review and real-device acceptance pending; deployment not authorized';
// Only the fields these cases edit or read; the generator sees the whole manifest.
interface Source {
  schema: string;
  deployment?: {authorized?: unknown; decision?: unknown};
  dep2: {
    runtimeRoot: string; rootRel: string; rootUrl: string; sha256: string; fileSetSha256: string; addedSetSha256: string;
    fileCount: number; totalBytes: number; objectCount: number;
    root: {path: string; sha256: string; decodedSha256: string; bytes: number; decodedBytes: number};
    legacy: {allBytesEqual: boolean}; boundsVerification: {testedActSprPairs: number};
  };
  boundsEvidence: {rootRel: string; sha256: string; checkedPairs: number; passedPairs: number; rejectCount: number; skippedPairCount: number; skippedLayersTotal: number};
}
interface Built {notDeployed: boolean; deployable: boolean; blockers: string[]; rootUrl: string; authorization?: {decision: string}}
type Edit = (source: Source) => void;
const tracked = () => JSON.parse(readFileSync(sourceFile, 'utf8')) as Source;

function generate(edit: Edit) {
  const base = process.env.G211_TEST_TMP_ROOT || join(tmpdir(), 'odin-a0v3-authorization-tests');
  mkdirSync(base, {recursive: true});
  const dir = mkdtempSync(join(base, 'case-'));
  try {
    const source = tracked();
    edit(source);
    const input = join(dir, 'source.json'), out = join(dir, 'record.json');
    writeFileSync(input, JSON.stringify(source, null, 2) + '\n');
    const env: NodeJS.ProcessEnv = {...process.env};
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(process.execPath, ['--max-old-space-size=128', script, '--execute', '--source', input, '--out', out],
      {cwd: repo, encoding: 'utf8', windowsHide: true, timeout: 10_000, maxBuffer: 128 * 1024, env});
    const record = result.status === 0 ? JSON.parse(readFileSync(out, 'utf8')) as Built : null;
    return {result, record, stdout: result.status === 0 ? JSON.parse(result.stdout) as {deployable: boolean} : null};
  } finally { rmSync(dir, {recursive: true, force: true}); }
}

describe('a0v3 record deployment authorization', () => {
  it('the tracked source manifest carries the ruling and regenerates an authorized record', () => {
    const decision = tracked().deployment?.decision;
    expect(decision).toMatch(/2026-11-12/);
    const {result, record, stdout} = generate(() => {});
    expect(result.status, result.stderr).toBe(0);
    expect(record).toMatchObject({notDeployed: false, deployable: true, blockers: [], authorization: {decision}});
    expect(record!.rootUrl).toBe('/ro/client/appearance/root.72b5a141f45a8d91.json');
    expect(stdout!.deployable).toBe(true);
  }, 30_000);

  const unauthorized: Array<[string, Edit]> = [
    ['no deployment block (what an evidence re-import writes)', source => { delete source.deployment; }],
    ['authorized:false', source => { source.deployment = {...source.deployment, authorized: false}; }],
    ['authorized:false without a decision', source => { source.deployment = {authorized: false}; }],
    ['authorized:1 is not true', source => { source.deployment = {...source.deployment, authorized: 1}; }],
    ['authorized:"true" is not true', source => { source.deployment = {...source.deployment, authorized: 'true'}; }],
  ];
  for (const [name, edit] of unauthorized) it(`stays unauthorized: ${name}`, () => {
    const {result, record, stdout} = generate(edit);
    expect(result.status, result.stderr).toBe(0);
    expect(record).toMatchObject({notDeployed: true, deployable: false, blockers: [PENDING]});
    expect(Object.hasOwn(record!, 'authorization')).toBe(false);
    expect(stdout!.deployable).toBe(false);
  }, 30_000);

  for (const [name, decision] of [['missing', undefined], ['empty', ''], ['blank', ' \t'], ['not text', 5]] as const)
    it(`refuses authorized:true with a ${name} decision`, () => {
      const {result} = generate(source => { source.deployment = {authorized: true, decision}; });
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/AUTHORIZATION_DECISION_REQUIRED/);
    }, 30_000);
});

// Every edit below breaks exactly one buildRecord check and keeps the others satisfied,
// so the case only fails closed while that one check exists.
describe('a0v3 record generator fails closed on each inconsistent source field', () => {
  const hex = (char: string) => char.repeat(64);
  const rows: Array<[string, Edit, RegExp]> = [
    ['source schema', s => { s.schema = 'odin-a0v3-private-assets-source/2'; }, /SOURCE_SCHEMA_MISMATCH/],
    ['runtime root', s => { s.dep2.runtimeRoot = 'ro/client/other'; s.dep2.rootUrl = '/ro/client/other/' + s.dep2.rootRel; }, /ERR_ASSERTION/],
    ['root name shape', s => {
      const rel = s.dep2.rootRel + 'x';
      s.dep2.rootRel = rel; s.dep2.root.path = rel + '.br'; s.dep2.rootUrl = '/ro/client/appearance/' + rel; s.boundsEvidence.rootRel = rel;
    }, /ERR_ASSERTION/],
    ['root file path', s => { s.dep2.root.path = 'root.72b5a141f45a8d91.json'; }, /ERR_ASSERTION/],
    ['root URL', s => { s.dep2.rootUrl = '/ro/client/appearance/root.0000000000000000.json'; }, /ERR_ASSERTION/],
    ['bounds evidence root', s => { s.boundsEvidence.rootRel = 'root.0000000000000000.json'; }, /BOUNDS_ROOT_MISMATCH/],
    ['dep2 manifest sha', s => { s.dep2.sha256 = hex('z'); }, /ERR_ASSERTION/],
    ['root sha', s => { s.dep2.root.sha256 = hex('z'); }, /ERR_ASSERTION/],
    ['file set sha', s => { s.dep2.fileSetSha256 = hex('z'); }, /ERR_ASSERTION/],
    ['added set sha', s => { s.dep2.addedSetSha256 = hex('z'); }, /ERR_ASSERTION/],
    ['bounds evidence sha', s => { s.boundsEvidence.sha256 = hex('z'); }, /ERR_ASSERTION/],
    ['root content sha shape', s => { s.dep2.root.decodedSha256 = s.dep2.root.decodedSha256.slice(0, 16) + 'z'.repeat(48); }, /ERR_ASSERTION/],
    ['negative fileCount', s => { s.dep2.fileCount = -1; }, /INVALID_METADATA_COUNT/],
    ['negative totalBytes', s => { s.dep2.totalBytes = -1; }, /INVALID_METADATA_COUNT/],
    ['negative objectCount', s => { s.dep2.objectCount = -1; }, /INVALID_METADATA_COUNT/],
    ['negative root.bytes', s => { s.dep2.root.bytes = -1; }, /INVALID_METADATA_COUNT/],
    ['negative root.decodedBytes', s => { s.dep2.root.decodedBytes = -1; }, /INVALID_METADATA_COUNT/],
    ['negative checkedPairs', s => { s.boundsEvidence.checkedPairs = -1; }, /INVALID_METADATA_COUNT/],
    ['negative passedPairs', s => { s.boundsEvidence.passedPairs = -1; }, /INVALID_METADATA_COUNT/],
    ['negative rejectCount', s => { s.boundsEvidence.rejectCount = -1; }, /INVALID_METADATA_COUNT/],
    ['negative skippedPairCount', s => { s.boundsEvidence.skippedPairCount = -1; }, /INVALID_METADATA_COUNT/],
    ['negative skippedLayersTotal', s => { s.boundsEvidence.skippedLayersTotal = -1; }, /INVALID_METADATA_COUNT/],
    ['fractional count', s => { s.dep2.objectCount = 1.5; }, /INVALID_METADATA_COUNT/],
    ['file count sum', s => { s.dep2.fileCount += 1; }, /ERR_ASSERTION/],
    ['byte total sum', s => { s.dep2.totalBytes += 1; }, /ERR_ASSERTION/],
    ['legacy bytes changed', s => { s.dep2.legacy.allBytesEqual = false; }, /ERR_ASSERTION/],
    ['bounds rejects', s => { s.boundsEvidence.rejectCount = 1; }, /BOUNDS_REJECTED/],
    ['no bounds pairs checked', s => { s.boundsEvidence.checkedPairs = 0; s.boundsEvidence.passedPairs = 0; s.dep2.boundsVerification.testedActSprPairs = 0; }, /ERR_ASSERTION/],
    ['bounds pairs not all passed', s => { s.boundsEvidence.passedPairs -= 1; }, /ERR_ASSERTION/],
    ['bounds pairs differ from dep2', s => { s.dep2.boundsVerification.testedActSprPairs += 1; }, /ERR_ASSERTION/],
    ['root content identity', s => { s.dep2.root.decodedSha256 = hex('0'); }, /ERR_ASSERTION/],
  ];
  for (const [name, edit, reason] of rows) it(name, () => {
    const {result} = generate(edit);
    expect(result.status, result.stdout).toBe(1);
    expect(result.stderr).toMatch(reason);
  }, 30_000);
});
