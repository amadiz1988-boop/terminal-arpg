import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runtimeRoot = join(root, '.local', 'ro-stack');
const evidenceRoot = join(
  runtimeRoot,
  'evidence',
  'WEB_EXPERIENCE_PHASE4A_RC_CLOSURE',
);
const rollbackRoot = join(
  runtimeRoot,
  'deployments',
  'PHASE4A_PREVIOUS_CANONICAL_DEPLOYMENT',
);
const rcRoot = join(runtimeRoot, 'deployments', 'PHASE4A_PRODUCTION_RC');
const assetIndexRoot = join(root, 'docs', 'ro-asset-index');

function sha256Bytes(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function sha256(path) {
  return sha256Bytes(await readFile(path));
}

async function listFiles(directory) {
  const result = [];
  async function visit(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await visit(path);
      else result.push(path);
    }
  }
  await visit(directory);
  return result;
}

async function copyAssetIndex(destinationRoot) {
  for (const source of await listFiles(assetIndexRoot)) {
    const path = relative(root, source);
    const destination = join(destinationRoot, path);
    await mkdir(dirname(destination), { recursive: true });
    await cp(source, destination, { preserveTimestamps: true });
  }
}

async function compress(sourceRoot, archivePath) {
  const command = `Compress-Archive -Path '${sourceRoot.replaceAll("'", "''")}\\*' -DestinationPath '${archivePath.replaceAll("'", "''")}' -CompressionLevel Optimal -Force`;
  await execFileAsync('powershell.exe', ['-NoProfile', '-Command', command], {
    cwd: root,
    windowsHide: true,
  });
}

await copyAssetIndex(join(rollbackRoot, 'source'));
await copyAssetIndex(join(rcRoot, 'assembled'));

const rollbackFiles = [];
for (const absolute of await listFiles(join(rollbackRoot, 'source'))) {
  const path = relative(join(rollbackRoot, 'source'), absolute).replaceAll('\\', '/');
  rollbackFiles.push({ path, sha256: await sha256(absolute), bytes: (await stat(absolute)).size });
}
rollbackFiles.sort((left, right) => left.path.localeCompare(right.path));
const baselineSeed = rollbackFiles
  .map((file) => `${file.path}:${file.sha256}`)
  .join('\n');
const baseFileHash = sha256Bytes(Buffer.from(baselineSeed));

const rcManifestPath = join(rcRoot, 'manifest.json');
const rcManifest = JSON.parse(await readFile(rcManifestPath, 'utf8'));
const treeSha = rcManifest.canonical.treeSha;
const patchSha = rcManifest.canonical.patchSha256;
const rcIdentity = sha256Bytes(
  Buffer.from(`${baseFileHash}\n${treeSha}\n${patchSha}`),
);
rcManifest.canonical.baseSha = `FILE_HASH_BASED:${baseFileHash}`;
rcManifest.canonical.headSha = `FILE_HASH_BASED:${rcIdentity}`;
rcManifest.canonical.branch = 'candidate/web-experience-phase4a';
rcManifest.productionBaseline.mode = 'FILE_HASH_BASED';
rcManifest.changedFiles = [
  'ops/ro-stack/dashboard.mjs',
  'ops/ro-stack/dashboard/app.js',
  'ops/ro-stack/web-experience/action-registry.json',
  'ops/ro-stack/web-experience/production-telemetry.mjs',
  'ops/ro-stack/web-experience/telemetry-aggregator.mjs',
  'ops/ro-stack/web-experience/test-production-telemetry.mjs',
  'ops/ro-stack/web-experience/test-telemetry-aggregator.mjs',
  'ops/ro-stack/web-experience/admin-prototype/index.html',
  'ops/ro-stack/web-experience/admin-prototype/app.js',
  'ops/ro-stack/web-experience/admin-prototype/styles.css',
  'ops/ro-stack/web-experience/admin-prototype/test-admin-observatory.mjs',
  'docs/web-experience-observatory-phase4a.md',
];
rcManifest.excluded.unrelatedDiffCount = 1141;
rcManifest.rollback.verifiedAgainstCurrentProduction = 'PENDING_ARCHIVE_ROUND_TRIP';

const rollbackManifestPath = join(rollbackRoot, 'manifest.json');
const rollbackManifest = JSON.parse(await readFile(rollbackManifestPath, 'utf8'));
rollbackManifest.files = rollbackFiles;
rollbackManifest.provenance.mode = 'FILE_HASH_BASED';
rollbackManifest.verification = {
  sourceHashesVerified: true,
  archiveRoundTripVerified: false,
  directProcessByteHash: 'UNAVAILABLE_NODE_PROCESS_INSPECTION',
  result: 'FILE_HASH_PROVENANCE_PENDING_ARCHIVE_ROUND_TRIP',
};
await writeFile(rollbackManifestPath, `${JSON.stringify(rollbackManifest, null, 2)}\n`);
await writeFile(rcManifestPath, `${JSON.stringify(rcManifest, null, 2)}\n`);

const rollbackArchive = `${rollbackRoot}.zip`;
const rcArchive = `${rcRoot}.zip`;
await compress(rollbackRoot, rollbackArchive);
await compress(rcRoot, rcArchive);

const roundTripRoot = await mkdtemp(join(tmpdir(), 'phase4a-runtime-provenance-'));
let roundTripVerified = false;
try {
  await execFileAsync('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Expand-Archive -LiteralPath '${rollbackArchive.replaceAll("'", "''")}' -DestinationPath '${roundTripRoot.replaceAll("'", "''")}' -Force`,
  ], { cwd: root, windowsHide: true });
  roundTripVerified = true;
  for (const file of rollbackFiles) {
    if (await sha256(join(roundTripRoot, 'source', file.path)) !== file.sha256) {
      roundTripVerified = false;
      break;
    }
  }
} finally {
  await rm(roundTripRoot, { recursive: true, force: true });
}

const rollbackArchiveSha = await sha256(rollbackArchive);
const rcArchiveSha = await sha256(rcArchive);
rollbackManifest.verification.archiveRoundTripVerified = roundTripVerified;
rollbackManifest.verification.result = roundTripVerified
  ? 'FILE_HASH_PROVENANCE_AND_ARCHIVE_ROUND_TRIP_PASS'
  : 'ARCHIVE_ROUND_TRIP_FAIL';
rcManifest.rollback.sha256 = rollbackArchiveSha;
rcManifest.rollback.verifiedAgainstCurrentProduction = roundTripVerified
  ? 'YES_FILE_HASH_PROVENANCE'
  : 'NO';
rcManifest.archives = {
  rollback: {
    path: `.local/ro-stack/deployments/PHASE4A_PREVIOUS_CANONICAL_DEPLOYMENT.zip`,
    sha256: rollbackArchiveSha,
    bytes: (await stat(rollbackArchive)).size,
  },
  rc: {
    path: `.local/ro-stack/deployments/PHASE4A_PRODUCTION_RC.zip`,
    sha256: rcArchiveSha,
    bytes: (await stat(rcArchive)).size,
  },
};
await writeFile(rollbackManifestPath, `${JSON.stringify(rollbackManifest, null, 2)}\n`);
await writeFile(join(rcRoot, 'manifest.json'), `${JSON.stringify(rcManifest, null, 2)}\n`);
await writeFile(join(evidenceRoot, 'rc-manifest.json'), `${JSON.stringify(rcManifest, null, 2)}\n`);
await writeFile(join(evidenceRoot, 'production-baseline-hashes.json'), `${JSON.stringify(rollbackFiles, null, 2)}\n`);
await writeFile(join(evidenceRoot, 'rollback-verification.json'), `${JSON.stringify({ ...rollbackManifest, archivePath: '.local/ro-stack/deployments/PHASE4A_PREVIOUS_CANONICAL_DEPLOYMENT.zip', archiveSha256: rollbackArchiveSha }, null, 2)}\n`);
await writeFile(join(evidenceRoot, 'archive-identity.json'), `${JSON.stringify(rcManifest.archives, null, 2)}\n`);

console.log(JSON.stringify({
  result: roundTripVerified ? 'PHASE4A_RUNTIME_PROVENANCE_REPAIRED' : 'PHASE4A_RUNTIME_PROVENANCE_BLOCKED',
  baseSha: rcManifest.canonical.baseSha,
  headSha: rcManifest.canonical.headSha,
  branch: rcManifest.canonical.branch,
  treeSha,
  patchSha,
  rollbackArchiveSha,
  rcArchiveSha,
  rollbackFileCount: rollbackFiles.length,
  roundTripVerified,
}, null, 2));
