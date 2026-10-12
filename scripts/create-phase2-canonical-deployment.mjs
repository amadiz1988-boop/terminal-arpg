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
import { dirname, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runtimeRoot = join(root, '.local', 'ro-stack');
const deploymentRoot = join(
  runtimeRoot,
  'deployments',
  'PHASE2_CANONICAL_DEPLOYMENT',
);
const sourceRoot = join(deploymentRoot, 'source');
const archivePath = `${deploymentRoot}.zip`;
const sourceFiles = [
  'package.json',
  'package-lock.json',
  'ops/ro-stack/dashboard.mjs',
  'ops/ro-stack/dashboard/app.js',
  'ops/ro-stack/openkore-plugins/status-export/status-export.pl',
  'ops/ro-stack/quest-runtime/openkore-bridge.mjs',
  'ops/ro-stack/web-observation.mjs',
];
const launchFiles = [
  'ops/ro-stack/dashboard-service.ps1',
  'ops/ro-stack/openkore-instance.ps1',
  'ops/ro-stack/ro-stack.ps1',
  'ops/ro-stack/stack.config.psd1',
];

async function sha256(path) {
  const hash = createHash('sha256');
  hash.update(await readFile(path));
  return hash.digest('hex');
}

async function run(executable, args) {
  const { stdout } = await execFileAsync(executable, args, {
    cwd: root,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout.trim();
}

try {
  await stat(deploymentRoot);
  throw new Error(`canonical deployment already exists: ${deploymentRoot}`);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

await mkdir(sourceRoot, { recursive: true });
const files = [];
for (const source of [...sourceFiles, ...launchFiles]) {
  const absoluteSource = join(root, source);
  const destination = join(sourceRoot, source);
  await mkdir(dirname(destination), { recursive: true });
  await cp(absoluteSource, destination, { preserveTimestamps: true });
  files.push({
    path: source.replaceAll('\\', '/'),
    sha256: await sha256(absoluteSource),
    bytes: (await stat(absoluteSource)).size,
    role: sourceFiles.includes(source) ? 'runtime-source' : 'launch-config',
  });
}

const dashboardState = JSON.parse(
  await readFile(join(runtimeRoot, 'dashboard', 'state.json'), 'utf8'),
);
const processInfo = JSON.parse(
  await run('powershell.exe', [
    '-NoProfile',
    '-Command',
    `$p=Get-CimInstance Win32_Process -Filter \"ProcessId=${dashboardState.pid}\"; ` +
      `$g=Get-Process -Id ${dashboardState.pid}; ` +
      `[pscustomobject]@{ExecutablePath=$p.ExecutablePath;CommandLine=$p.CommandLine;` +
      `FileVersion=$g.MainModule.FileVersionInfo.FileVersion;ProductVersion=$g.MainModule.FileVersionInfo.ProductVersion}|ConvertTo-Json -Compress`,
  ]),
);
const health = await fetch('http://127.0.0.1:8788/api/internal/health').then(
  (response) => response.json(),
);
const packageLock = JSON.parse(
  await readFile(join(root, 'package-lock.json'), 'utf8'),
);
const envKeys = new Set();
for (const source of files) {
  const text = await readFile(join(root, source.path), 'utf8');
  for (const match of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g))
    envKeys.add(match[1]);
  for (const match of text.matchAll(/\$env:([A-Z][A-Z0-9_]*)/gi))
    envKeys.add(match[1].toUpperCase());
}
const gitCommit = await run('git.exe', ['rev-parse', 'HEAD']);
const gitStatus = await run('git.exe', ['status', '--porcelain=v1']);
const nodeVersion = process.version;
const npmVersion = await run('powershell.exe', [
  '-NoProfile',
  '-Command',
  'npm --version',
]);
const identitySeed = files
  .map((file) => `${file.path}:${file.sha256}`)
  .sort()
  .join('\n');
const deploymentIdentity = createHash('sha256')
  .update(`${gitCommit}\n${identitySeed}`)
  .digest('hex');
const manifest = {
  schemaVersion: 1,
  name: 'PHASE2_CANONICAL_DEPLOYMENT',
  rollbackReady: true,
  capturedAt: new Date().toISOString(),
  deploymentIdentity,
  repository: {
    root,
    commit: gitCommit,
    dirty: Boolean(gitStatus),
    statusSha256: createHash('sha256').update(gitStatus).digest('hex'),
  },
  runtime: {
    dashboardPid: dashboardState.pid,
    dashboardStartedAt: dashboardState.startedAt,
    executablePath: processInfo.ExecutablePath,
    commandLine: processInfo.CommandLine,
    nodeVersion,
    npmVersion,
    fileVersion: processInfo.FileVersion,
    productVersion: processInfo.ProductVersion,
  },
  dependencyIdentity: {
    lockfileVersion: packageLock.lockfileVersion,
    packageLockSha256: files.find((file) => file.path === 'package-lock.json')
      ?.sha256,
    rootPackage: packageLock.packages?.[''] ?? null,
  },
  environmentKeyNames: [...envKeys].sort(),
  launchConfig: launchFiles.map((path) => path.replaceAll('\\', '/')),
  files,
  healthAtCapture: {
    services: health.services,
    dashboardPid: health.runtime?.pid,
    observationPolicy: health.monitoring?.observationPolicy,
  },
};
await writeFile(
  join(deploymentRoot, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
  'utf8',
);
await writeFile(join(deploymentRoot, 'git-status.txt'), `${gitStatus}\n`, 'utf8');
await cp(
  join(root, 'scripts', 'restore-phase2-canonical-deployment.ps1'),
  join(deploymentRoot, 'restore-phase2-canonical-deployment.ps1'),
);

const verificationRoot = await mkdtemp(join(tmpdir(), 'phase2-restore-check-'));
try {
  for (const file of files) {
    const destination = join(verificationRoot, file.path);
    await mkdir(dirname(destination), { recursive: true });
    await cp(join(sourceRoot, file.path), destination);
    if ((await sha256(destination)) !== file.sha256)
      throw new Error(`restore verification mismatch: ${file.path}`);
  }
} finally {
  await rm(verificationRoot, { recursive: true, force: true });
}

await run('powershell.exe', [
  '-NoProfile',
  '-Command',
  `Compress-Archive -Path '${deploymentRoot.replaceAll("'", "''")}\\*' -DestinationPath '${archivePath.replaceAll("'", "''")}' -CompressionLevel Optimal`,
]);
const archive = {
  path: relative(root, archivePath).replaceAll('\\', '/'),
  sha256: await sha256(archivePath),
  bytes: (await stat(archivePath)).size,
};
await writeFile(
  join(deploymentRoot, 'archive-identity.json'),
  `${JSON.stringify(archive, null, 2)}\n`,
  'utf8',
);

console.log(
  JSON.stringify(
    {
      result: 'PHASE2_CANONICAL_DEPLOYMENT_READY',
      rollbackReady: true,
      deploymentIdentity,
      artifact: relative(root, deploymentRoot).replaceAll('\\', '/'),
      archive,
      files: files.length,
    },
    null,
    2,
  ),
);
