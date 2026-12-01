// Metadata only: no licensed assets are opened. Deployment authority is never decided here; the record is
// deployable only when the source manifest carries a `deployment` ruling ({authorized: true, decision}).
// Default: dry run. --execute writes; --check compares exact bytes without writing.
// Normal rerun: node scripts/build-odin-a0v3-private-asset-record.mjs --check
// Refresh compact metadata from preserved evidence (never rerun historical helpers):
// node scripts/build-odin-a0v3-private-asset-record.mjs --dep2-manifest <json> --bounds-evidence <json> --historical-provenance <json> --execute
// --source <json> and --out <json> override the repository metadata/output paths.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const repo = fileURLToPath(new URL('../', import.meta.url));
const scriptRel = 'scripts/build-odin-a0v3-private-asset-record.mjs';
const sourceRel = 'docs/project-control/odin-a0v3-private-assets.source.json';
const recordRel = 'docs/project-control/odin-a0v3-private-assets.json';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';
const pick = (value, keys) => Object.fromEntries(keys.map(key => {
  assert.ok(Object.hasOwn(value, key), `MISSING_METADATA: ${key}`);
  return [key, value[key]];
}));
const rootKeys = ['path', 'bytes', 'sha256', 'decodedBytes', 'decodedSha256'];
const boundsKeys = ['pass', 'strictRejectedPairs', 'testedActSprPairs', 'passedActSprPairs', 'strictSprites', 'independentSpriteFrames', 'sourcePathsShaVerified', 'allLegacyBytesCompared'];
const generatorKeys = ['command', 'helperSha256', 'producer', 'producerSha256', 'sourceSelectorSha256', 'statusCommand', 'statusHelperSha256'];

// Project only public-safe metadata; outputRoot, file lists and source extraction paths stay private.
function compactSource(manifestFile, boundsFile, provenanceFile) {
  const manifestBytes = fs.readFileSync(manifestFile), m = JSON.parse(manifestBytes);
  const boundsBytes = fs.readFileSync(boundsFile), b = JSON.parse(boundsBytes);
  const p = JSON.parse(fs.readFileSync(provenanceFile));
  assert.equal(m.schema, 'g211-a0v3-dep2-v1');
  assert.equal(b.schema, 'g211-a0v3-r4-rejects-v1');
  assert.equal(p.manifestSha256, sha(manifestBytes), 'HISTORICAL_MANIFEST_SHA_MISMATCH');
  assert.equal(p.rootRel, m.rootRel);
  assert.deepEqual(p.root, {...pick(m.root, rootKeys), path: m.runtimeRoot + '/' + m.root.path});
  assert.equal(m.files.length, m.fileCount);
  assert.equal(m.files.reduce((sum, row) => sum + row.bytes, 0), m.totalBytes);
  const subset = predicate => {
    const rows = m.files.filter(predicate);
    return {fileCount: rows.length, totalBytes: rows.reduce((sum, row) => sum + row.bytes, 0)};
  };
  assert.deepEqual(subset(row => row.legacy), pick(m.legacy, ['fileCount', 'totalBytes']));
  assert.deepEqual(subset(row => !row.legacy), pick(m.added, ['fileCount', 'totalBytes']));
  return {
    schema: 'odin-a0v3-private-assets-source/1',
    scope: 'Preserved machine-produced metadata only; not full-asset revalidation or deployment approval.',
    dep2: {
      privateEvidence: path.basename(manifestFile), sha256: sha(manifestBytes),
      ...pick(m, ['runtimeRoot', 'rootRel', 'rootUrl']), root: pick(m.root, rootKeys),
      ...pick(m, ['fileCount', 'totalBytes']),
      objectCount: m.files.filter(row => row.path.startsWith('obj/') || row.path.startsWith('raw/')).length,
      legacy: pick(m.legacy, ['fileCount', 'totalBytes', 'allBytesEqual']),
      added: {
        ...pick(m.added, ['fileCount', 'totalBytes', 'rawShards']),
        raw: Object.fromEntries(['act', 'spr', 'pal'].map(type => [type, pick(m.added.raw[type], ['files', 'bytes', 'decodedBytes'])])),
        objects: subset(row => !row.legacy && row.path.startsWith('raw/')),
        shards: subset(row => !row.legacy && row.path.startsWith('shard/')),
      },
      ...pick(m, ['fileSetSha256', 'addedSetSha256']),
      boundsVerification: pick(m.boundsVerification, boundsKeys),
      deferred: m.deferred.map(row => ({
        assets: row.assets, sha256: row.sha256, sourceBytes: row.raw,
        encodedBytes: row.enc, compressedSha256: row.compressedSha256, excluded: true,
      })),
    },
    boundsEvidence: {
      privateEvidence: path.basename(boundsFile), sha256: sha(boundsBytes),
      ...pick(b, ['rootRel', 'checkedPairs', 'passedPairs', 'rejectCount', 'skippedPairCount', 'skippedLayersTotal']),
    },
    historicalGenerator: pick(p.generator, generatorKeys),
  };
}

function buildRecord(source, sourceBytes) {
  assert.equal(source.schema, 'odin-a0v3-private-assets-source/1', 'SOURCE_SCHEMA_MISMATCH');
  const m = source.dep2, b = source.boundsEvidence;
  assert.equal(m.runtimeRoot, 'ro/client/appearance');
  assert.match(m.rootRel, /^root\.[a-f0-9]{16}\.json$/);
  assert.equal(m.root.path, m.rootRel + '.br');
  assert.equal(m.rootUrl, '/' + m.runtimeRoot + '/' + m.rootRel);
  assert.equal(b.rootRel, m.rootRel, 'BOUNDS_ROOT_MISMATCH');
  for (const value of [m.sha256, m.root.sha256, m.root.decodedSha256, m.fileSetSha256, m.addedSetSha256, b.sha256]) {
    assert.match(value, /^[a-f0-9]{64}$/);
  }
  for (const value of [m.fileCount, m.totalBytes, m.objectCount, m.root.bytes, m.root.decodedBytes, b.checkedPairs, b.passedPairs, b.rejectCount, b.skippedPairCount, b.skippedLayersTotal]) {
    assert.ok(Number.isSafeInteger(value) && value >= 0, 'INVALID_METADATA_COUNT');
  }
  assert.equal(m.fileCount, m.legacy.fileCount + m.added.fileCount);
  assert.equal(m.totalBytes, m.legacy.totalBytes + m.added.totalBytes);
  assert.equal(m.legacy.allBytesEqual, true);
  assert.equal(b.rejectCount, 0, 'BOUNDS_REJECTED');
  assert.ok(b.checkedPairs > 0);
  assert.equal(b.checkedPairs, b.passedPairs);
  assert.equal(b.checkedPairs, m.boundsVerification.testedActSprPairs);
  assert.equal(m.root.decodedSha256.slice(0, 16), m.rootRel.slice(5, 21));
  const historicalGenerator = pick(source.historicalGenerator, generatorKeys);
  // Deployment authority is a hand-entered ruling in the source manifest, never inferred from the metadata.
  // compactSource() rewrites the manifest without it, so a re-imported tree starts unauthorized again.
  const ruling = source.deployment, authorized = ruling?.authorized === true;
  if (authorized) assert.ok(typeof ruling.decision === 'string' && ruling.decision.trim() !== '', 'AUTHORIZATION_DECISION_REQUIRED');
  return {
    schema: 'odin-a0v3-private-assets/1',
    source: 'User-authorized private RO Client originals; licensed bytes are not for public Git.',
    notDeployed: !authorized, deployable: authorized,
    ...pick(m, ['runtimeRoot', 'rootRel', 'rootUrl']),
    root: {...m.root, path: m.runtimeRoot + '/' + m.root.path},
    ...pick(m, ['fileCount', 'totalBytes', 'objectCount', 'legacy', 'added', 'fileSetSha256', 'addedSetSha256']),
    // These are preserved historical observations, not measurements repeated by this generator.
    determinism: {sameOutputRerunWrites: 0, reverseOrderWrites: 0, secondCopy: false},
    boundsVerification: {
      ...pick(m.boundsVerification, boundsKeys), pass: true, strictRejectedPairs: b.rejectCount,
      testedActSprPairs: b.checkedPairs, passedActSprPairs: b.passedPairs,
      skippedAbsentLayers: {pairs: b.skippedPairCount, layers: b.skippedLayersTotal, evidence: b.privateEvidence},
    },
    blockers: authorized ? [] : ['Central review and real-device acceptance pending; deployment not authorized'],
    ...(authorized ? {authorization: {decision: ruling.decision}} : {}),
    deferred: m.deferred,
    dep2: {
      privateEvidence: m.privateEvidence, sha256: m.sha256, fileCount: m.fileCount,
      contains: 'Runtime-relative file paths, exact encoded bytes/SHA256, decoded bytes/SHA256, legacy/addition flags; machine output root remains private evidence.',
      boundsSupersededBy: b.privateEvidence,
    },
    generator: {
      ...historicalGenerator,
      repositoryCommand: 'node ' + scriptRel + ' --execute',
      repositoryHelperSha256: sha(fs.readFileSync(path.join(repo, scriptRel))),
      sourceManifest: sourceRel, sourceManifestSha256: sha(sourceBytes),
      verificationScope: 'Repository metadata reproducibility only; historical helper provenance retained; no licensed assets revalidated.',
    },
  };
}

function main() {
  const {values: args} = parseArgs({options: {
    execute: {type: 'boolean'}, check: {type: 'boolean'},
    source: {type: 'string'}, out: {type: 'string'},
    'dep2-manifest': {type: 'string'}, 'bounds-evidence': {type: 'string'}, 'historical-provenance': {type: 'string'},
  }});
  assert.ok(!(args.execute && args.check), 'CHECK_EXECUTE_CONFLICT');
  const imports = ['dep2-manifest', 'bounds-evidence', 'historical-provenance'].filter(key => args[key]);
  assert.ok(imports.length === 0 || imports.length === 3, 'ALL_THREE_EVIDENCE_INPUTS_REQUIRED');
  assert.ok(!(args.check && imports.length), 'CHECK_REQUIRES_REPOSITORY_SOURCE');
  const sourceFile = path.resolve(args.source || path.join(repo, sourceRel));
  const out = path.resolve(args.out || path.join(repo, recordRel));
  assert.notEqual(sourceFile, out, 'SOURCE_OUTPUT_CONFLICT');
  const sourceBytes = imports.length
    ? Buffer.from(json(compactSource(args['dep2-manifest'], args['bounds-evidence'], args['historical-provenance'])))
    : fs.readFileSync(sourceFile);
  const record = buildRecord(JSON.parse(sourceBytes), sourceBytes), bytes = json(record);
  if (args.check) {
    assert.ok(fs.readFileSync(out, 'utf8') === bytes, 'PRIVATE_ASSET_RECORD_MISMATCH');
  } else if (args.execute) {
    if (imports.length) fs.writeFileSync(sourceFile, sourceBytes);
    fs.writeFileSync(out, bytes);
  }
  console.log(JSON.stringify({mode: args.check ? 'CHECK' : args.execute ? 'EXECUTE' : 'DRY_RUN',
    match: args.check ? true : undefined, fileCount: record.fileCount, totalBytes: record.totalBytes,
    rootRel: record.rootRel, recordSha256: sha(bytes), sourceManifestSha256: sha(sourceBytes),
    deployable: record.deployable, assetsRevalidated: false}));
}

try { main(); } catch (error) {
  console.error([error.code, error.message].filter(Boolean).join(': '));
  process.exitCode = 1;
}
