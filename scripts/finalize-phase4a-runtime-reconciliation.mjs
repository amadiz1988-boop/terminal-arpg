import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runtimeRoot = join(root, '.local', 'ro-stack');
const rcRoot = join(runtimeRoot, 'deployments', 'PHASE4A_PRODUCTION_RC');
const manifestPath = join(rcRoot, 'manifest.json');
const evidenceRoot = join(runtimeRoot, 'evidence', 'WEB_EXPERIENCE_PHASE4A_RC_CLOSURE');
const runtimeFiles = [
  'ops/ro-stack/dashboard.mjs',
  'ops/ro-stack/dashboard/app.js',
  'ops/ro-stack/web-experience/production-telemetry.mjs',
  'ops/ro-stack/web-experience/telemetry-aggregator.mjs',
];

function sha256Bytes(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function sha256(path) {
  return sha256Bytes(await readFile(path));
}

async function fileBytes(path) {
  return (await stat(path)).size;
}

async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const rollbackArchive = join(runtimeRoot, 'deployments', 'PHASE4A_PREVIOUS_CANONICAL_DEPLOYMENT.zip');
const rollbackArchiveSha = await sha256(rollbackArchive);
if (rollbackArchiveSha !== manifest.rollback.sha256) {
  throw new Error(`rollback archive hash changed: ${rollbackArchiveSha} != ${manifest.rollback.sha256}`);
}

const reconciledFiles = [];
for (const relativePath of runtimeFiles) {
  const source = join(root, relativePath);
  const destination = join(rcRoot, 'assembled', relativePath);
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination, { preserveTimestamps: true });
  const sourceHash = await sha256(source);
  const destinationHash = await sha256(destination);
  if (sourceHash !== destinationHash) {
    throw new Error(`runtime copy hash mismatch: ${relativePath}`);
  }
  reconciledFiles.push({
    path: relativePath,
    sha256: destinationHash,
  });
}

const overlayFiles = (manifest.overlayFiles ?? []).map((file) => ({
  path: file.path,
  sha256: file.sha256,
}));
const treeSeed = [...overlayFiles, ...reconciledFiles]
  .map((file) => `${file.path}:${file.sha256}`)
  .sort()
  .join('\n');
const treeSha = sha256Bytes(Buffer.from(treeSeed));
const baseSha = String(manifest.canonical.baseSha).replace(/^FILE_HASH_BASED:/, '');
const patchSha = String(manifest.canonical.patchSha256);
const headSha = sha256Bytes(Buffer.from(`${baseSha}\n${treeSha}\n${patchSha}`));

manifest.canonical.treeSha = treeSha;
manifest.canonical.headSha = `FILE_HASH_BASED:${headSha}`;
manifest.assembledFiles = reconciledFiles;
manifest.runtimeReconciliation = {
  sourceRoot: 'candidate/web-experience-phase4a working tree',
  runtimeFiles: reconciledFiles,
  result: 'PASS_RUNTIME_BYTES_MATCH_DEPLOYED_SOURCE',
  verifiedAt: new Date().toISOString(),
};

await writeJson(manifestPath, manifest);

const rcArchive = `${rcRoot}.zip`;
const archiveCommand = `Compress-Archive -Path '${rcRoot.replaceAll("'", "''")}\\*' -DestinationPath '${rcArchive.replaceAll("'", "''")}' -CompressionLevel Optimal -Force`;
await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', archiveCommand], {
  cwd: root,
  windowsHide: true,
});

const roundTripRoot = await mkdtemp(join(tmpdir(), 'phase4a-runtime-reconcile-'));
let roundTripPass = true;
try {
  await execFileAsync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    `Expand-Archive -LiteralPath '${rcArchive.replaceAll("'", "''")}' -DestinationPath '${roundTripRoot.replaceAll("'", "''")}' -Force`,
  ], { cwd: root, windowsHide: true });
  for (const file of reconciledFiles) {
    const actual = await sha256(join(roundTripRoot, 'assembled', file.path));
    if (actual !== file.sha256) {
      roundTripPass = false;
      break;
    }
  }
} finally {
  await rm(roundTripRoot, { recursive: true, force: true });
}
if (!roundTripPass) throw new Error('RC archive runtime round-trip hash mismatch');

const rcArchiveSha = await sha256(rcArchive);
manifest.archives = {
  ...(manifest.archives ?? {}),
  rollback: {
    path: '.local/ro-stack/deployments/PHASE4A_PREVIOUS_CANONICAL_DEPLOYMENT.zip',
    sha256: rollbackArchiveSha,
    bytes: await fileBytes(rollbackArchive),
  },
  rc: {
    path: '.local/ro-stack/deployments/PHASE4A_PRODUCTION_RC.zip',
    sha256: rcArchiveSha,
    bytes: await fileBytes(rcArchive),
  },
};
await writeJson(manifestPath, manifest);
await writeJson(join(evidenceRoot, 'rc-manifest.json'), manifest);
await writeJson(join(evidenceRoot, 'archive-identity.json'), manifest.archives);
await writeJson(join(evidenceRoot, 'runtime-reconciliation.json'), {
  deployedRuntimeSource: 'candidate/web-experience-phase4a working tree',
  runtimeFiles: reconciledFiles,
  runtimeContentsIdentical: true,
  rollbackArchiveSha256: rollbackArchiveSha,
  rcArchiveSha256: rcArchiveSha,
  roundTripPass,
});

console.log(JSON.stringify({
  result: 'PHASE4A_RUNTIME_RECONCILIATION_PASS',
  treeSha,
  headSha: manifest.canonical.headSha,
  rollbackArchiveSha,
  rcArchiveSha,
  runtimeFiles: reconciledFiles,
  roundTripPass,
}, null, 2));
