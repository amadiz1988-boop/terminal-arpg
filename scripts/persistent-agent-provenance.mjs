import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(import.meta.url);
const repositoryRoot = resolve(dirname(scriptPath), '..');
const defaultManifestPath = join(
  repositoryRoot,
  'ops',
  'ro-stack',
  'persistent-agent',
  'persistent-agent-source-manifest.json',
);
const allowedRoles = new Set([
  'CANONICAL',
  'GENERATED',
  'DERIVED',
  'TEST_ONLY',
  'DOCUMENTATION',
]);

function fail(message) {
  throw new Error(message);
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex').toUpperCase();
}

function normalizedText(buffer) {
  return Buffer.from(buffer.toString('utf8').replace(/\r\n?/g, '\n'), 'utf8');
}

function fileHash(path, mode = 'rawBytes') {
  const bytes = readFileSync(path);
  return sha256(mode === 'normalizedLfUtf8' ? normalizedText(bytes) : bytes);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    encoding: options.encoding ?? 'utf8',
    env: process.env,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    fail(
      `${command} ${args.join(' ')} failed (${result.status}): ${String(result.stderr || result.stdout).trim()}`,
    );
  }
  return result;
}

function parseArgs(argv) {
  const values = { command: argv[2] ?? 'preflight' };
  for (let index = 3; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) fail(`Unexpected argument: ${token}`);
    const key = token.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith('--')) values[key] = true;
    else {
      values[key] = next;
      index += 1;
    }
  }
  return values;
}

function loadManifest(path = defaultManifestPath) {
  const absolutePath = resolve(path);
  return { absolutePath, manifest: JSON.parse(readFileSync(absolutePath, 'utf8')) };
}

function hasForbiddenAbsolutePath(value) {
  if (typeof value === 'string')
    return /^[A-Za-z]:[\\/]/.test(value) || /^\\\\/.test(value) || value.startsWith('/');
  if (Array.isArray(value)) return value.some(hasForbiddenAbsolutePath);
  if (value && typeof value === 'object') return Object.values(value).some(hasForbiddenAbsolutePath);
  return false;
}

function assertRelativeRepoPath(path, label) {
  if (!path || typeof path !== 'string') fail(`${label} must be a non-empty string`);
  if (isAbsolute(path) || /^[A-Za-z]:[\\/]/.test(path) || /^\\\\/.test(path))
    fail(`${label} contains an absolute path: ${path}`);
  const normalized = path.replaceAll('\\', '/');
  if (normalized.split('/').includes('..')) fail(`${label} escapes the repository: ${path}`);
}

function validateManifestShape(manifest) {
  if (manifest.schemaVersion !== 1) fail('Unsupported manifest schemaVersion');
  for (const field of [
    'terminalArpgCommit',
    'rAthenaBaseCommit',
    'canonicalPatchPath',
    'canonicalPatchSha256',
    'bootstrapPatchPath',
    'bootstrapPatchSha256',
    'artifactProvenancePath',
  ]) {
    if (typeof manifest[field] !== 'string' || !manifest[field]) fail(`Missing ${field}`);
  }
  if (hasForbiddenAbsolutePath(manifest)) fail('Manifest contains a local absolute path');
  for (const collection of [
    'assetClassification',
    'productionFiles',
    'sequenceFiles',
    'configFiles',
    'toolFiles',
    'generatedArtifacts',
  ]) {
    if (!Array.isArray(manifest[collection])) fail(`${collection} must be an array`);
  }
  for (const item of manifest.assetClassification) {
    if (!allowedRoles.has(item.role)) fail(`Invalid role for ${item.asset}: ${item.role}`);
  }
  for (const item of manifest.productionFiles) {
    if (item.role !== 'CANONICAL')
      fail(`productionFiles must contain only CANONICAL inputs: ${item.path}`);
    assertRelativeRepoPath(item.path, 'productionFiles.path');
    if (item.destinationPath) assertRelativeRepoPath(item.destinationPath, 'destinationPath');
    if (/((^|\/)(test|tests|fixtures?|\.tmp|tmp)(\/|$))|\bcid\b/i.test(item.path))
      fail(`Test-only contamination in productionFiles: ${item.path}`);
  }
  for (const collection of ['sequenceFiles', 'configFiles']) {
    for (const item of manifest[collection]) assertRelativeRepoPath(item.path, `${collection}.path`);
  }
  assertRelativeRepoPath(manifest.canonicalPatchPath, 'canonicalPatchPath');
  assertRelativeRepoPath(manifest.bootstrapPatchPath, 'bootstrapPatchPath');
  assertRelativeRepoPath(manifest.artifactProvenancePath, 'artifactProvenancePath');
}

function validateHashes(manifest, root = repositoryRoot) {
  const failures = [];
  const entries = [
    ...manifest.productionFiles,
    ...manifest.sequenceFiles,
    ...manifest.configFiles,
    ...manifest.toolFiles,
  ];
  for (const entry of entries) {
    const absolutePath = resolve(root, entry.path);
    if (!existsSync(absolutePath) || !statSync(absolutePath).isFile()) {
      failures.push(`${entry.path}: missing`);
      continue;
    }
    const actual = fileHash(absolutePath, entry.hashMode ?? manifest.hashPolicy.textHashMode);
    if (actual !== entry.expectedSha256.toUpperCase())
      failures.push(`${entry.path}: expected ${entry.expectedSha256}, got ${actual}`);
  }
  const patchPath = resolve(root, manifest.canonicalPatchPath);
  if (!existsSync(patchPath)) failures.push(`${manifest.canonicalPatchPath}: missing`);
  else {
    const actual = fileHash(patchPath, 'rawBytes');
    if (actual !== manifest.canonicalPatchSha256.toUpperCase())
      failures.push(
        `${manifest.canonicalPatchPath}: expected ${manifest.canonicalPatchSha256}, got ${actual}`,
      );
  }
  const bootstrapPath = resolve(root, manifest.bootstrapPatchPath);
  if (!existsSync(bootstrapPath)) failures.push(`${manifest.bootstrapPatchPath}: missing`);
  else {
    const actual = fileHash(bootstrapPath, 'rawBytes');
    if (actual !== manifest.bootstrapPatchSha256.toUpperCase())
      failures.push(
        `${manifest.bootstrapPatchPath}: expected ${manifest.bootstrapPatchSha256}, got ${actual}`,
      );
  }
  if (failures.length) fail(`Hash validation failed:\n${failures.join('\n')}`);
}

function validateSequenceFiles(manifest, root = repositoryRoot) {
  for (const entry of manifest.sequenceFiles) {
    const sequence = JSON.parse(readFileSync(resolve(root, entry.path), 'utf8'));
    if (!Number.isInteger(sequence.taskId) || sequence.taskId <= 0)
      fail(`${entry.path}: invalid taskId`);
    if (typeof sequence.sequenceId !== 'string' || !sequence.sequenceId)
      fail(`${entry.path}: invalid sequenceId`);
    if (!Array.isArray(sequence.steps) || sequence.steps.length === 0)
      fail(`${entry.path}: steps must be non-empty`);
    if (sequence.steps.some((step) => typeof step?.type !== 'string' || !step.type))
      fail(`${entry.path}: every step needs a typed action`);
  }
}

function assertTrackedProductionFiles(manifest, root = repositoryRoot) {
  const paths = [
    manifest.canonicalPatchPath,
    manifest.bootstrapPatchPath,
    manifest.artifactProvenancePath,
    ...manifest.productionFiles.map((entry) => entry.path),
    ...manifest.sequenceFiles.map((entry) => entry.path),
    ...manifest.configFiles.map((entry) => entry.path),
    ...manifest.toolFiles.map((entry) => entry.path),
  ];
  for (const path of new Set(paths))
    run('git', ['ls-files', '--error-unmatch', '--', path], { cwd: root });
}

function verifyRepositoryBase(manifest, args, root = repositoryRoot) {
  const object = run('git', ['rev-parse', `${manifest.terminalArpgCommit}^{commit}`], {
    cwd: root,
  }).stdout.trim();
  if (object.toLowerCase() !== manifest.terminalArpgCommit.toLowerCase())
    fail('terminalArpgCommit does not resolve exactly');
  run('git', ['merge-base', '--is-ancestor', manifest.terminalArpgCommit, 'HEAD'], { cwd: root });
  const head = run('git', ['rev-parse', 'HEAD'], { cwd: root }).stdout.trim();
  const expectedHead =
    args['expected-repository-sha'] || process.env.PERSISTENT_AGENT_EXPECTED_REPOSITORY_SHA;
  if (expectedHead && head.toLowerCase() !== String(expectedHead).toLowerCase())
    fail(`Repository HEAD mismatch: expected ${expectedHead}, got ${head}`);
  console.log(`REPOSITORY_HEAD=${head}`);
}

function resolveRAthenaRoot(args) {
  const value = args['rathena-root'] || process.env.RATHENA_SOURCE_ROOT;
  if (!value) fail('Set RATHENA_SOURCE_ROOT or pass --rathena-root');
  return resolve(value);
}

function assertCleanLockedRAthena(manifest, rAthenaRoot) {
  const head = run('git', ['rev-parse', 'HEAD'], { cwd: rAthenaRoot }).stdout.trim();
  if (head.toLowerCase() !== manifest.rAthenaBaseCommit.toLowerCase())
    fail(`rAthena base mismatch: expected ${manifest.rAthenaBaseCommit}, got ${head}`);
  if (run('git', ['status', '--porcelain'], { cwd: rAthenaRoot }).stdout.trim())
    fail('Locked rAthena source must be clean');
  for (const entry of manifest.rAthenaBaseFiles ?? []) {
    const path = resolve(rAthenaRoot, entry.path);
    const actual = fileHash(path, entry.hashMode ?? manifest.hashPolicy.textHashMode);
    if (actual !== entry.expectedSha256.toUpperCase())
      fail(`${entry.path}: expected ${entry.expectedSha256}, got ${actual}`);
  }
}

function copyCanonicalOverlay(manifest, materializedRoot) {
  for (const entry of manifest.productionFiles.filter((item) => item.destinationPath))
    cpSync(resolve(repositoryRoot, entry.path), resolve(materializedRoot, entry.destinationPath), {
      force: true,
    });
}

function createCleanClone(manifest, rAthenaRoot) {
  const root = mkdtempSync(join(tmpdir(), 'persistent-agent-provenance-'));
  run('git', ['clone', '--quiet', '--no-hardlinks', rAthenaRoot, root]);
  run('git', ['checkout', '--quiet', manifest.rAthenaBaseCommit], { cwd: root });
  return root;
}

function materializeBootstrap(manifest, root) {
  run(
    'git',
    ['apply', '--whitespace=nowarn', resolve(repositoryRoot, manifest.bootstrapPatchPath)],
    { cwd: root },
  );
  run('git', ['add', '--all'], { cwd: root });
}

function generateRolloutPatch(manifest, rAthenaRoot) {
  const temporaryRoot = createCleanClone(manifest, rAthenaRoot);
  try {
    materializeBootstrap(manifest, temporaryRoot);
    copyCanonicalOverlay(manifest, temporaryRoot);
    const targetPaths = manifest.productionFiles
      .filter((entry) => entry.destinationPath)
      .map((entry) => entry.destinationPath);
    const result = run('git', ['diff', '--binary', '--no-ext-diff', '--', ...targetPaths], {
      cwd: temporaryRoot,
      encoding: 'buffer',
    });
    return Buffer.from(result.stdout);
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
}

function validateMaterializedFiles(manifest, root) {
  const failures = [];
  for (const entry of manifest.productionFiles.filter((item) => item.destinationPath)) {
    const path = resolve(root, entry.destinationPath);
    const actual = fileHash(path, entry.hashMode ?? manifest.hashPolicy.textHashMode);
    if (actual !== entry.expectedSha256.toUpperCase())
      failures.push(`${entry.destinationPath}: expected ${entry.expectedSha256}, got ${actual}`);
  }
  if (failures.length) fail(`Materialized source mismatch:\n${failures.join('\n')}`);
}

function verifyPatchReproducibility(manifest, rAthenaRoot, write = false) {
  assertCleanLockedRAthena(manifest, rAthenaRoot);
  const generated = generateRolloutPatch(manifest, rAthenaRoot);
  const generatedHash = sha256(generated);
  if (generatedHash !== manifest.canonicalPatchSha256.toUpperCase())
    fail(
      `Generated patch hash mismatch: expected ${manifest.canonicalPatchSha256}, got ${generatedHash}`,
    );
  const canonicalPath = resolve(repositoryRoot, manifest.canonicalPatchPath);
  if (write) writeFileSync(canonicalPath, generated);
  else if (!readFileSync(canonicalPath).equals(generated))
    fail('Generated patch bytes differ from the canonical rollout patch');

  const reconstruction = createCleanClone(manifest, rAthenaRoot);
  try {
    const bootstrap = resolve(repositoryRoot, manifest.bootstrapPatchPath);
    run('git', ['apply', '--check', '--whitespace=nowarn', bootstrap], { cwd: reconstruction });
    run('git', ['apply', '--whitespace=nowarn', bootstrap], { cwd: reconstruction });
    const rollout = resolve(repositoryRoot, manifest.canonicalPatchPath);
    run('git', ['apply', '--check', '--whitespace=nowarn', rollout], { cwd: reconstruction });
    run('git', ['apply', '--whitespace=nowarn', rollout], { cwd: reconstruction });
    validateMaterializedFiles(manifest, reconstruction);
    run('git', ['apply', '--reverse', '--check', '--whitespace=nowarn', rollout], {
      cwd: reconstruction,
    });
    run('git', ['apply', '--reverse', '--whitespace=nowarn', rollout], { cwd: reconstruction });
    run('git', ['apply', '--reverse', '--check', '--whitespace=nowarn', bootstrap], {
      cwd: reconstruction,
    });
    run('git', ['apply', '--reverse', '--whitespace=nowarn', bootstrap], { cwd: reconstruction });
    const status = run('git', ['status', '--porcelain'], { cwd: reconstruction }).stdout.trim();
    if (status) fail(`Reverse apply did not restore a clean rAthena tree:\n${status}`);
  } finally {
    rmSync(reconstruction, { recursive: true, force: true });
  }
  console.log('PATCH_REPRODUCIBILITY_PASS');
  console.log('STACK_RECONSTRUCTION_PASS');
}

function writeGeneratedPatch(manifest, rAthenaRoot) {
  assertCleanLockedRAthena(manifest, rAthenaRoot);
  const generated = generateRolloutPatch(manifest, rAthenaRoot);
  writeFileSync(resolve(repositoryRoot, manifest.canonicalPatchPath), generated);
  console.log(`GENERATED_PATCH_SHA256=${sha256(generated)}`);
  console.log('Update manifest hashes, then run persistent-agent:preflight.');
}

function validateArtifactProvenance(manifest, manifestPath, args) {
  const path = resolve(repositoryRoot, manifest.artifactProvenancePath);
  const provenance = JSON.parse(readFileSync(path, 'utf8'));
  if (provenance.sourceCommit !== manifest.terminalArpgCommit)
    fail('Artifact sourceCommit does not match terminalArpgCommit');
  if (provenance.rAthenaCommit !== manifest.rAthenaBaseCommit)
    fail('Artifact rAthenaCommit does not match rAthenaBaseCommit');
  if (provenance.patchSha256 !== manifest.canonicalPatchSha256)
    fail('Artifact patchSha256 does not match canonicalPatchSha256');
  const manifestHash = fileHash(manifestPath, 'rawBytes');
  if (provenance.sourceManifestSha256 !== manifestHash)
    fail(`Artifact sourceManifestSha256 mismatch: expected ${manifestHash}`);
  const binaryPath = args.binary || process.env.PERSISTENT_AGENT_BINARY;
  if (binaryPath) {
    const actual = fileHash(resolve(binaryPath), 'rawBytes');
    if (actual !== provenance.binarySha256.toUpperCase())
      fail(`Binary hash mismatch: expected ${provenance.binarySha256}, got ${actual}`);
  }
  const rebuildBinaryPath = args['rebuild-binary'] || process.env.PERSISTENT_AGENT_REBUILD_BINARY;
  if (rebuildBinaryPath) {
    const actual = fileHash(resolve(rebuildBinaryPath), 'rawBytes');
    if (actual !== provenance.rebuildVerification?.binarySha256?.toUpperCase())
      fail(
        `Rebuild binary hash mismatch: expected ${provenance.rebuildVerification?.binarySha256}, got ${actual}`,
      );
  }
  console.log('ARTIFACT_PROVENANCE_PASS');
}

function validateAll(manifestPath, args, requireTracked = false) {
  const { absolutePath, manifest } = loadManifest(manifestPath);
  validateManifestShape(manifest);
  validateHashes(manifest);
  validateSequenceFiles(manifest);
  verifyRepositoryBase(manifest, args);
  if (requireTracked) assertTrackedProductionFiles(manifest);
  validateArtifactProvenance(manifest, absolutePath, args);
  console.log('MANIFEST_VALIDATION_PASS');
  return manifest;
}

function expectFailure(label, action) {
  try {
    action();
  } catch {
    console.log(`${label}_PASS`);
    return;
  }
  fail(`${label} did not fail closed`);
}

function runNegativeTests(manifestPath) {
  const { manifest } = loadManifest(manifestPath);
  validateManifestShape(manifest);
  validateHashes(manifest);
  expectFailure('TEST_CONTAMINATION_NEGATIVE', () =>
    validateManifestShape({
      ...structuredClone(manifest),
      productionFiles: [
        ...manifest.productionFiles,
        {
          path: 'fixtures/fake-agent.cpp',
          role: 'CANONICAL',
          expectedSha256: '0'.repeat(64),
        },
      ],
    }),
  );
  expectFailure('ABSOLUTE_PATH_NEGATIVE', () =>
    validateManifestShape({
      ...structuredClone(manifest),
      generatedArtifacts: [
        ...manifest.generatedArtifacts,
        { artifactType: 'bad', role: 'GENERATED', path: 'C:\\temp\\bad.patch' },
      ],
    }),
  );
  expectFailure('STALE_PATCH_NEGATIVE', () =>
    validateHashes({ ...structuredClone(manifest), canonicalPatchSha256: '0'.repeat(64) }),
  );
  const changed = structuredClone(manifest);
  changed.productionFiles[0].expectedSha256 = '0'.repeat(64);
  expectFailure('MODIFIED_SOURCE_NEGATIVE', () => validateHashes(changed));
  console.log('NEGATIVE_TESTS_PASS');
}

function showVersion(manifestPath) {
  const { absolutePath, manifest } = loadManifest(manifestPath);
  const provenance = JSON.parse(
    readFileSync(resolve(repositoryRoot, manifest.artifactProvenancePath), 'utf8'),
  );
  console.log(`terminal-arpg: ${manifest.terminalArpgCommit}`);
  console.log(`rAthena: ${manifest.rAthenaBaseCommit}`);
  console.log(`patch: ${manifest.canonicalPatchSha256}`);
  console.log(`manifest: ${fileHash(absolutePath, 'rawBytes')}`);
  console.log(`binary: ${provenance.binaryName} ${provenance.binarySha256}`);
  console.log(
    `sequences: ${manifest.sequenceFiles.map((entry) => `${entry.path} ${entry.expectedSha256}`).join(', ')}`,
  );
}

function main() {
  const args = parseArgs(process.argv);
  const manifestPath = args.manifest || defaultManifestPath;
  if (args.command === 'version') return showVersion(manifestPath);
  if (args.command === 'validate') return void validateAll(manifestPath, args);
  if (args.command === 'test') return runNegativeTests(manifestPath);
  const { manifest } = loadManifest(manifestPath);
  if (args.command === 'patch') {
    validateManifestShape(manifest);
    if (args.write === true) writeGeneratedPatch(manifest, resolveRAthenaRoot(args));
    else {
      validateHashes(manifest);
      verifyPatchReproducibility(manifest, resolveRAthenaRoot(args));
    }
    return;
  }
  if (args.command === 'preflight') {
    const validated = validateAll(manifestPath, args, true);
    verifyPatchReproducibility(validated, resolveRAthenaRoot(args));
    runNegativeTests(manifestPath);
    console.log('TEST_CONTAMINATION_GATE_PASS');
    console.log('PRODUCTION_PREFLIGHT_PASS');
    return;
  }
  fail(`Unknown command: ${args.command}`);
}

try {
  main();
} catch (error) {
  console.error(`PRODUCTION_PREFLIGHT_FAIL: ${error.message}`);
  process.exitCode = 1;
}
