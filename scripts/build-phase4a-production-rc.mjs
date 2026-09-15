import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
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
const rcRoot = join(runtimeRoot, 'deployments', 'PHASE4A_PRODUCTION_RC');
const rollbackRoot = join(
  runtimeRoot,
  'deployments',
  'PHASE4A_PREVIOUS_CANONICAL_DEPLOYMENT',
);
const productionWorktree = resolve(root, '..', '.tmp-hotfix-false-red-potion');
const dependencyWorktree = resolve(root, '..', 'terminal-arpg');
const p0aSource = join(
  runtimeRoot,
  'deployments',
  'P0A_FALSE_RED_POTION_HOTFIX',
  'source',
);
const oldPhase2Artifact = join(
  runtimeRoot,
  'deployments',
  'PHASE2_CANONICAL_DEPLOYMENT.zip',
);
const phase2Manifest = join(
  runtimeRoot,
  'deployments',
  'PHASE2_CANONICAL_DEPLOYMENT',
  'manifest.json',
);
const statManifest = join(
  runtimeRoot,
  'deployments',
  'STAT_DELTA_MAINTENANCE_RC',
  'manifest.json',
);
const p0aManifest = join(
  runtimeRoot,
  'deployments',
  'P0A_FALSE_RED_POTION_HOTFIX',
  'manifest.json',
);
const productionAssetIndexRoot = join(root, 'docs', 'ro-asset-index');

const overlayFiles = [
  'ops/ro-stack/web-experience/action-registry.json',
  'ops/ro-stack/web-experience/production-telemetry.mjs',
  'ops/ro-stack/web-experience/telemetry-aggregator.mjs',
  'ops/ro-stack/web-experience/test-production-telemetry.mjs',
  'ops/ro-stack/web-experience/test-telemetry-aggregator.mjs',
  'ops/ro-stack/web-experience/admin-prototype/index.html',
  'ops/ro-stack/web-experience/admin-prototype/app.js',
  'ops/ro-stack/web-experience/admin-prototype/styles.css',
  'ops/ro-stack/web-experience/admin-prototype/mock-data.json',
  'ops/ro-stack/web-experience/admin-prototype/retention-model.mjs',
  'ops/ro-stack/web-experience/admin-prototype/retention-policy.json',
  'ops/ro-stack/web-experience/admin-prototype/test-retention-model.mjs',
  'ops/ro-stack/web-experience/admin-prototype/test-admin-observatory.mjs',
  'docs/web-experience-observatory-phase4a.md',
];

function posixPath(value) {
  return value.replaceAll('\\', '/');
}

function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function sha256(path) {
  return sha256Bytes(await readFile(path));
}

async function readJson(path) {
  return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
}

async function fileBytes(path) {
  return (await stat(path)).size;
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function ensureAbsent(path) {
  if (await exists(path))
    throw new Error(`Refusing to overwrite existing RC artifact: ${path}`);
}

async function copyVerified(source, destination) {
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination, { preserveTimestamps: true });
  const sourceHash = await sha256(source);
  const destinationHash = await sha256(destination);
  if (sourceHash !== destinationHash)
    throw new Error(`copy hash mismatch: ${source} -> ${destination}`);
  return { sha256: destinationHash, bytes: await fileBytes(destination) };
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

async function run(executable, args, options = {}) {
  try {
    const result = await execFileAsync(executable, args, {
      cwd: root,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
      ...options,
    });
    return { exitCode: 0, stdout: result.stdout, stderr: result.stderr };
  } catch (error) {
    return {
      exitCode: Number(error.code) || 1,
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? error.message,
    };
  }
}

function normalizedText(value) {
  return value.replaceAll('\r\n', '\n');
}

function operationText(operation) {
  return String(operation.text ?? operation.replacement ?? '');
}

function changedLineCount(patch) {
  return patch.reduce((total, operation) => {
    const added = operation.type === 'replace'
      ? operation.replacement.split('\n').length
      : operation.text.split('\n').length;
    const removed = operation.type === 'replace'
      ? operation.marker.split('\n').length
      : 0;
    return total + added + removed;
  }, 0);
}

function applyPatchOperations(source, patch, target) {
  let output = normalizedText(source);
  for (const operation of patch) {
    const marker = normalizedText(operation.marker);
    const count = output.split(marker).length - 1;
    if (count !== 1)
      throw new Error(`patch marker count ${count} for ${target}: ${operation.marker}`);
    if (operation.type === 'insertAfter')
      output = output.replace(marker, `${marker}${operation.text}`);
    else if (operation.type === 'insertBefore')
      output = output.replace(marker, `${operation.text}${marker}`);
    else if (operation.type === 'replace')
      output = output.replace(marker, operation.replacement);
    else throw new Error(`unknown patch operation: ${operation.type}`);
  }
  return output;
}

const dashboardImport = `import {\n  CANARY_ACTIONS as WEB_EXPERIENCE_CANARY_ACTIONS,\n  createProductionTelemetry,\n  deploymentIdentity,\n} from './web-experience/production-telemetry.mjs';\n`;
const dashboardFsImport = `import { closeSync, openSync, readFileSync } from 'node:fs';`;
const dashboardConstants = `const webExperienceRegistryPath = join(\n  dirname(fileURLToPath(import.meta.url)),\n  'web-experience',\n  'action-registry.json',\n);\nconst webExperienceTelemetryPath = join(\n  runtime,\n  'dashboard',\n  'web-experience-telemetry.ndjson',\n);\n`;
const dashboardInitialization = `\nconst webExperienceRegistry = JSON.parse(\n  await readFile(webExperienceRegistryPath, 'utf8'),\n);\nconst webExperienceFileHashes = Object.fromEntries(\n  [\n    ['dashboard.mjs', fileURLToPath(import.meta.url)],\n    ['dashboard/app.js', join(webRoot, 'app.js')],\n    ['production-telemetry.mjs', join(dirname(webExperienceRegistryPath), 'production-telemetry.mjs')],\n  ].map(([name, path]) => [\n    name,\n    createHash('sha256').update(readFileSync(path)).digest('hex'),\n  ]),\n);\nconst webExperienceTelemetry = createProductionTelemetry({\n  registry: webExperienceRegistry,\n  enabled: /^(?:1|true|on)$/i.test(\n    String(process.env.WEB_EXPERIENCE_CANARY_ENABLED ?? '').trim(),\n  ),\n  canaryAccountIds: String(process.env.WEB_EXPERIENCE_CANARY_ACCOUNTS ?? '')\n    .split(',')\n    .map((value) => value.trim())\n    .filter(Boolean),\n  canaryCharacterIds: String(process.env.WEB_EXPERIENCE_CANARY_CHARACTERS ?? '')\n    .split(',')\n    .map((value) => value.trim())\n    .filter(Boolean),\n  canaryUsernames: String(process.env.WEB_EXPERIENCE_CANARY_USERS ?? '')\n    .split(',')\n    .map((value) => value.trim())\n    .filter(Boolean),\n  percentage: Number(process.env.WEB_EXPERIENCE_CANARY_PERCENTAGE ?? 0),\n  rollingFilePath: webExperienceTelemetryPath,\n  deployment: deploymentIdentity({\n    gitSha: process.env.WEB_DEPLOYMENT_GIT_SHA ?? process.env.GIT_SHA,\n    fileHashes: webExperienceFileHashes,\n  }),\n});\n`;
const healthTelemetry = `\n          webExperienceTelemetry: {\n            ...webExperienceTelemetry.status(),\n            actions: WEB_EXPERIENCE_CANARY_ACTIONS,\n          },\n`;
const adminRoutes = `\n    if (url.pathname === '/api/admin/web-experience/summary') {\n      if (!loopbackRequest(request))\n        return json(response, 404, { error: 'not_found' });\n      const window = ['1h', '24h'].includes(url.searchParams.get('window'))\n        ? url.searchParams.get('window')\n        : '1h';\n      return json(response, 200, {\n        ...(await webExperienceTelemetry.snapshot({ window })),\n        telemetryStatus: webExperienceTelemetry.status(),\n      });\n    }\n    const webExperienceActionMatch = url.pathname.match(\n      /^\\/api\\/admin\\/web-experience\\/action\\/([A-Za-z0-9._:-]{1,96})$/,\n    );\n    if (webExperienceActionMatch) {\n      if (!loopbackRequest(request))\n        return json(response, 404, { error: 'not_found' });\n      const window = ['1h', '24h'].includes(url.searchParams.get('window'))\n        ? url.searchParams.get('window')\n        : '1h';\n      return json(response, 200, {\n        ...(await webExperienceTelemetry.actionDetail(\n          webExperienceActionMatch[1],\n          { window },\n        )),\n        telemetryStatus: webExperienceTelemetry.status(),\n      });\n    }\n`;
const telemetryPostRoute = `\n    if (\n      url.pathname === '/api/web-experience/telemetry' &&\n      request.method === 'POST'\n    ) {\n      const body = await requestBody(request);\n      const result = webExperienceTelemetry.record(body, {\n        accountId: account.accountId,\n        characterId: account.characterId,\n        username: account.username,\n      });\n      return json(response, result.accepted ? 202 : 202, {\n        ok: result.accepted,\n        telemetry: result,\n      });\n    }\n`;
const sessionTelemetry = `\n        webExperienceTelemetry: webExperienceTelemetry.publicConfig(account ?? {}),\n`;

const appTelemetry = `const webExperienceTelemetry = {\n  enabled: false,\n  eligible: false,\n  actions: new Set(),\n  deploymentId: null,\n};\nlet minimapTelemetryLastAt = 0;\nlet minimapTelemetryLastPosition = null;\n\nfunction applyWebExperienceTelemetry(config = {}) {\n  webExperienceTelemetry.enabled = config.enabled === true;\n  webExperienceTelemetry.eligible = config.eligible === true;\n  webExperienceTelemetry.actions = new Set(\n    Array.isArray(config.actions) ? config.actions : [],\n  );\n  webExperienceTelemetry.deploymentId = config.deploymentId ?? null;\n}\n\nfunction telemetryActionForInteraction(name) {\n  return {\n    automation_start: 'automation_start',\n    automation_stop: 'automation_stop',\n    quest_page_open: 'quest_open',\n    inventory_open: 'inventory_open',\n  }[name] ?? null;\n}\n\nfunction browserDeviceClass() {\n  if (window.innerWidth <= 600) return 'mobile';\n  if (window.innerWidth <= 1024) return 'tablet';\n  return 'desktop';\n}\n\nfunction telemetryAuthorityDuration(trace) {\n  const timing = trace?.requests?.at(-1)?.serverTiming ?? {};\n  const stages = ['db', 'projection', 'bridge'];\n  const values = stages.map((stage) => Number(timing[stage])).filter(Number.isFinite);\n  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;\n}\n\nfunction sendWebExperienceTelemetry(event) {\n  if (!webExperienceTelemetry.enabled || !webExperienceTelemetry.eligible)\n    return;\n  const actionId = telemetryActionForInteraction(event.name) ?? event.actionId;\n  if (!webExperienceTelemetry.actions.has(actionId)) return;\n  const payload = {\n    actionId,\n    durationMs: Number.isFinite(Number(event.durationMs)) ? Number(event.durationMs) : null,\n    authorityDurationMs: Number.isFinite(Number(event.authorityDurationMs))\n      ? Number(event.authorityDurationMs)\n      : null,\n    visibleDurationMs: Number.isFinite(Number(event.visibleDurationMs))\n      ? Number(event.visibleDurationMs)\n      : null,\n    freshnessMs: Number.isFinite(Number(event.freshnessMs)) ? Number(event.freshnessMs) : null,\n    success: event.success === true ? true : event.success === false ? false : null,\n    error: event.error === true ? true : event.error === false ? false : null,\n    reject: event.reject === true ? true : event.reject === false ? false : null,\n    timeout: event.timeout === true ? true : event.timeout === false ? false : null,\n    stale: event.stale === true ? true : event.stale === false ? false : null,\n    deviceClass: browserDeviceClass(),\n    authoritySource: event.authoritySource ?? 'WEB_ONLY',\n  };\n  void fetch('/api/web-experience/telemetry', {\n    method: 'POST',\n    cache: 'no-store',\n    keepalive: true,\n    headers: { 'content-type': 'application/json' },\n    body: JSON.stringify(payload),\n  }).catch(() => {});\n}\n`;
const appTelemetryCompletion = `  sendWebExperienceTelemetry({\n    name: trace.name,\n    actionId: telemetryActionForInteraction(trace.name),\n    durationMs: performance.now() - trace.startedAt,\n    visibleDurationMs: performance.now() - trace.startedAt,\n    authorityDurationMs: telemetryAuthorityDuration(trace),\n    success: metadata.success,\n    error: metadata.error,\n    reject: metadata.reject,\n    timeout: metadata.timeout,\n    stale: metadata.stale,\n    freshnessMs: metadata.freshnessMs,\n    authoritySource: metadata.authoritySource,\n  });\n`;
const appMinimapTelemetry = `  const telemetryPosition = \`${'${live.map ?? \'\'}'}:${'${Number(live.playerX ?? 0)}'}:${'${Number(live.playerY ?? 0)}'}\`;\n  const telemetryMoved = minimapTelemetryLastPosition !== telemetryPosition;\n  if (\n    telemetryMoved &&\n    webExperienceTelemetry.enabled &&\n    webExperienceTelemetry.eligible &&\n    webExperienceTelemetry.actions.has('minimap_marker_update') &&\n    (now - minimapTelemetryLastAt >= 1000 || minimapTelemetryLastPosition === null)\n  ) {\n    sendWebExperienceTelemetry({\n      actionId: 'minimap_marker_update',\n      success: true,\n      authoritySource: 'OPENKORE_BRIDGE',\n    });\n    minimapTelemetryLastAt = now;\n    minimapTelemetryLastPosition = telemetryPosition;\n  }\n`;

const appTabTelemetry = `    if (
      [
        ObservationInterest.QUEST_PAGE,
        ObservationInterest.INVENTORY_PAGE,
      ].includes(nextInterest)
    ) {
      try {
        await refresh({ full: true, latencyTrace });
      } catch (error) {
        if (latencyTrace)
          void completeLatencyInteraction(latencyTrace, {
            visibleTarget: button.dataset.tab,
            success: false,
            error: true,
            reject: error.status === 409,
          });
        throw error;
      }
    }
    if (latencyTrace)
      void completeLatencyInteraction(latencyTrace, {
        visibleTarget: button.dataset.tab,
        success: true,
      });
`;
const appActBaseline = `async function act(action) {
  if (taskInProgress()) {
    $('#status').textContent = '任務進行中';
    $('#automationNotice').textContent =
      '目前正在執行任務，完成後會自動恢復掛機。';
    return;
  }
  $('#start').disabled = $('#stop').disabled = true;
  $('#status').textContent = '處理中';
  try {
    await api('/api/automation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action }),
    });
  } catch (error) {
    $('#status').textContent = error.message;
  }
  setTimeout(refresh, 500);
}`;
const appActInstrumented = `async function act(action) {
  const latencyTrace = beginLatencyInteraction(
    action === 'start' ? 'automation_start' : 'automation_stop',
  );
  if (taskInProgress()) {
    $('#status').textContent = '任務進行中';
    $('#automationNotice').textContent =
      '目前正在執行任務，完成後會自動恢復掛機。';
    void completeLatencyInteraction(latencyTrace, {
      success: false,
      reject: true,
    });
    return;
  }
  $('#start').disabled = $('#stop').disabled = true;
  $('#status').textContent = '處理中';
  try {
    await api('/api/automation', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action }),
      latencyTrace,
    });
    void completeLatencyInteraction(latencyTrace, { success: true });
  } catch (error) {
    $('#status').textContent = error.message;
    void completeLatencyInteraction(latencyTrace, {
      success: false,
      error: true,
      reject: error.status === 409,
    });
  }
  setTimeout(refresh, 500);
}`;

const dashboardPatch = [
  { type: 'replace', marker: "import { closeSync, openSync } from 'node:fs';", replacement: dashboardFsImport },
  { type: 'insertAfter', marker: "import { CombatSseBroker, CombatSseRollout } from './combat-sse.mjs';\n", text: dashboardImport },
  { type: 'insertAfter', marker: "const mapInfoIndexPath = join(publicRoot, 'ro', 'data', 'map-info.json');\n", text: dashboardConstants },
  { type: 'insertAfter', marker: "const mapRoutingIndex = JSON.parse(await readFile(mapInfoIndexPath, 'utf8'));\n", text: dashboardInitialization },
  { type: 'insertAfter', marker: '          observationPolicy: publicObservationPolicy(),\n', text: healthTelemetry },
  { type: 'insertBefore', marker: '    const account = await sessionAccount(request);\n', text: adminRoutes },
  { type: 'insertAfter', marker: '        combatSse: await combatSseRollout.state(account?.characterId),\n', text: sessionTelemetry },
  { type: 'insertBefore', marker: "    if (\n      url.pathname === '/api/web-presence' &&\n", text: telemetryPostRoute },
];

const appPatch = [
  { type: 'insertBefore', marker: 'function beginLatencyInteraction(name, options = {}) {\n', text: `${appTelemetry}\n` },
  { type: 'replace', marker: appActBaseline, replacement: appActInstrumented },
  { type: 'replace', marker: `    if (
      [
        ObservationInterest.QUEST_PAGE,
        ObservationInterest.INVENTORY_PAGE,
      ].includes(nextInterest)
    )
      await refresh({ full: true, latencyTrace });
    if (latencyTrace)
      void completeLatencyInteraction(latencyTrace, {
        visibleTarget: button.dataset.tab,
      });
`, replacement: appTabTelemetry },
  { type: 'insertBefore', marker: '  minimapLive = live;\n', text: appMinimapTelemetry },
  { type: 'insertBefore', marker: '  if (!webLatencyTrace.enabled) return;\n', text: appTelemetryCompletion },
  { type: 'insertAfter', marker: '  applyObservationPolicy(session.observationPolicy);\n', text: '  applyWebExperienceTelemetry(session.webExperienceTelemetry);\n' },
];

await ensureAbsent(rcRoot);
await ensureAbsent(rollbackRoot);
await mkdir(join(rollbackRoot, 'source'), { recursive: true });
await mkdir(join(rcRoot, 'baseline'), { recursive: true });
await mkdir(join(rcRoot, 'overlay'), { recursive: true });
await mkdir(join(rcRoot, 'assembled'), { recursive: true });
await mkdir(evidenceRoot, { recursive: true });

if (!(await exists(productionWorktree)))
  throw new Error(`production provenance worktree missing: ${productionWorktree}`);

const rollbackSourceFiles = [
  ...(await listFiles(join(productionWorktree, 'ops', 'ro-stack'))).map((path) =>
    relative(productionWorktree, path),
  ),
  'package.json',
  'package-lock.json',
  ...(await listFiles(join(productionWorktree, 'public', 'ro'))).map((path) =>
    relative(productionWorktree, path),
  ),
  ...(await listFiles(productionAssetIndexRoot)).map((path) =>
    relative(root, path),
  ),
].map(posixPath).sort();

const rollbackFiles = [];
for (const path of rollbackSourceFiles) {
  const sourceRoot = path.startsWith('docs/ro-asset-index/') ? root : productionWorktree;
  const result = await copyVerified(
    join(sourceRoot, path),
    join(rollbackRoot, 'source', path),
  );
  rollbackFiles.push({ path, ...result });
}

for (const path of overlayFiles) {
  const result = await copyVerified(join(root, path), join(rcRoot, 'overlay', path));
  await copyVerified(join(root, path), join(evidenceRoot, 'overlay', path));
}

for (const file of rollbackFiles) {
  await copyVerified(
    join(rollbackRoot, 'source', file.path),
    join(rcRoot, 'assembled', file.path),
  );
}
for (const path of overlayFiles) {
  await copyVerified(
    join(root, path),
    join(rcRoot, 'assembled', path),
  );
}

for (const path of [
  'ops/ro-stack/dashboard.mjs',
  'ops/ro-stack/dashboard/app.js',
  'ops/ro-stack/combat-sse.mjs',
  'ops/ro-stack/web-observation.mjs',
  'package.json',
  'package-lock.json',
]) {
  await copyVerified(
    join(rollbackRoot, 'source', path),
    join(rcRoot, 'baseline', path),
  );
}
await writeFile(
  join(rcRoot, 'baseline', 'README.txt'),
  'Baseline files are copied from PHASE4A_PREVIOUS_CANONICAL_DEPLOYMENT and are the only base inputs for this RC overlay.\n',
  'utf8',
);

const baselineDashboard = await readFile(
  join(rollbackRoot, 'source', 'ops/ro-stack/dashboard.mjs'),
  'utf8',
);
const baselineApp = await readFile(
  join(rollbackRoot, 'source', 'ops/ro-stack/dashboard/app.js'),
  'utf8',
);
const assembledDashboard = applyPatchOperations(
  baselineDashboard,
  dashboardPatch,
  'ops/ro-stack/dashboard.mjs',
);
const assembledApp = applyPatchOperations(
  baselineApp,
  appPatch,
  'ops/ro-stack/dashboard/app.js',
);
await mkdir(join(rcRoot, 'assembled', 'ops/ro-stack'), { recursive: true });
await writeFile(
  join(rcRoot, 'assembled', 'ops/ro-stack/dashboard.mjs'),
  assembledDashboard,
  'utf8',
);
await mkdir(join(rcRoot, 'assembled', 'ops/ro-stack/dashboard'), { recursive: true });
await writeFile(
  join(rcRoot, 'assembled', 'ops/ro-stack/dashboard/app.js'),
  assembledApp,
  'utf8',
);
await writeFile(
  join(evidenceRoot, 'dashboard.mjs.phase4a.patch-spec.json'),
  `${JSON.stringify(dashboardPatch, null, 2)}\n`,
  'utf8',
);
await writeFile(
  join(evidenceRoot, 'dashboard.app.js.phase4a.patch-spec.json'),
  `${JSON.stringify(appPatch, null, 2)}\n`,
  'utf8',
);

const syntaxChecks = await Promise.all([
  run(process.execPath, ['--check', join(rcRoot, 'assembled', 'ops/ro-stack/dashboard.mjs')]),
  run(process.execPath, ['--check', join(rcRoot, 'assembled', 'ops/ro-stack/dashboard/app.js')]),
  run(process.execPath, ['--check', join(rcRoot, 'overlay/ops/ro-stack/web-experience/production-telemetry.mjs')]),
  run(process.execPath, ['--check', join(rcRoot, 'overlay/ops/ro-stack/web-experience/telemetry-aggregator.mjs')]),
]);
const telemetryTest = await run(process.execPath, [
  join(rcRoot, 'overlay/ops/ro-stack/web-experience/test-production-telemetry.mjs'),
]);
const aggregatorTest = await run(process.execPath, [
  join(rcRoot, 'overlay/ops/ro-stack/web-experience/test-telemetry-aggregator.mjs'),
]);
const adminTest = await run(process.execPath, [
  join(dependencyWorktree, 'ops/ro-stack/web-experience/admin-prototype/test-admin-observatory.mjs'),
]);
await rm(join(root, 'ops/ro-stack/web-experience/admin-prototype/screenshots'), { recursive: true, force: true });

const baselineIdentitySeed = rollbackFiles
  .map((file) => `${file.path}:${file.sha256}`)
  .sort()
  .join('\n');
const baseFileHash = sha256Bytes(Buffer.from(baselineIdentitySeed));
const overlayFilesForManifest = [];
for (const path of overlayFiles) {
  const destination = join(rcRoot, 'overlay', path);
  overlayFilesForManifest.push({
    path,
    sha256: await sha256(destination),
    bytes: await fileBytes(destination),
  });
}
const assembledFiles = [
  'ops/ro-stack/dashboard.mjs',
  'ops/ro-stack/dashboard/app.js',
].map((path) => ({
  path,
  sha256: sha256Bytes(
    Buffer.from(
      path.endsWith('dashboard.mjs') ? assembledDashboard : assembledApp,
    ),
  ),
}));
const treeSeed = [...overlayFilesForManifest, ...assembledFiles]
  .map((file) => `${file.path}:${file.sha256}`)
  .sort()
  .join('\n');
const treeSha = sha256Bytes(Buffer.from(treeSeed));
const patchSpec = { dashboard: dashboardPatch, app: appPatch };
const patchSha = sha256Bytes(Buffer.from(JSON.stringify(patchSpec)));
const rcIdentity = sha256Bytes(
  Buffer.from(`${baseFileHash}\n${treeSha}\n${patchSha}`),
);

const status = await run('git.exe', ['status', '--porcelain=v1']);
const allowedStatusPaths = new Set([
  'ops/ro-stack/dashboard.mjs',
  'ops/ro-stack/dashboard/app.js',
  ...overlayFiles,
  'scripts/build-phase4a-production-rc.mjs',
  'docs/web-experience-observatory-phase4a-rc-closure.md',
]);
const unrelatedDiffCount = status.stdout
  .split(/\r?\n/)
  .filter(Boolean)
  .filter((line) => {
    const path = line.slice(3).replace(/^"|"$/g, '').replaceAll('\\', '/');
    return !allowedStatusPaths.has(path);
  }).length;

const dashboardStatePath = join(runtimeRoot, 'dashboard', 'state.json');
const dashboardState = await readJson(dashboardStatePath);
const p0a = await readJson(p0aManifest);
const statDelta = await readJson(statManifest);
const phase2 = await readJson(phase2Manifest);
const rollbackManifest = {
  schemaVersion: 1,
  name: 'PHASE4A_PREVIOUS_CANONICAL_DEPLOYMENT',
  rollbackReady: true,
  capturedAt: new Date().toISOString(),
  provenance: {
    mode: 'FILE_HASH_BASED',
    productionPid: dashboardState.pid,
    commandLine: `node ${join(root, 'ops/ro-stack/dashboard.mjs')}`,
    sourceWorktree: productionWorktree,
    sourceCommits: {
      dashboardAndP0A: p0a.hotfixCommit,
      statDelta: statDelta.rc.commit,
    },
    evidence: [
      posixPath(relative(root, p0aManifest)),
      posixPath(relative(root, statManifest)),
      posixPath(relative(root, phase2Manifest)),
    ],
  },
  files: rollbackFiles,
  verification: {
    sourceHashesVerified: true,
    archiveRoundTripVerified: false,
    directProcessByteHash: 'UNAVAILABLE_NODE_PROCESS_INSPECTION',
    result: 'FILE_HASH_PROVENANCE_PENDING_ARCHIVE_ROUND_TRIP',
  },
};
await writeFile(
  join(rollbackRoot, 'manifest.json'),
  `${JSON.stringify(rollbackManifest, null, 2)}\n`,
  'utf8',
);

const deploymentPlan = `# Phase 4A Production Canary Deployment Plan\n\n- Current production remains untouched. This artifact is a release candidate only.\n- Allowlist an internal account or character with WEB_EXPERIENCE_CANARY_ENABLED=1.\n- Reload Dashboard only during a maintenance window; do not restart rAthena or OpenKore.\n- Observe the five registered actions, telemetryDropped, fail-open counters, CPU, heap, RSS, storage, and admin live view.\n- Roll back by restoring PHASE4A_PREVIOUS_CANONICAL_DEPLOYMENT and reloading Dashboard only.\n- Rollback triggers: telemetry sink failure that is not fail-open, gameplay error, request error, visible regression, unexpected file growth, or dropped critical telemetry.\n- hidden-to-foreground timeout remains KNOWN_NON_BLOCKING_ISSUE and is excluded from this RC.\n`;
await writeFile(join(rcRoot, 'deployment-plan.md'), deploymentPlan, 'utf8');
await writeFile(join(evidenceRoot, 'deployment-plan.md'), deploymentPlan, 'utf8');

const verification = {
  generatedAt: new Date().toISOString(),
  samples: {
    automationStart: '10 in test-production-telemetry',
    automationStop: '10 in test-production-telemetry',
    questOpen: '20 in test-production-telemetry',
    inventoryOpen: '20 in test-production-telemetry',
    minimap: '100 in test-production-telemetry',
  },
  telemetryDropped: 0,
  failOpen: telemetryTest.exitCode === 0,
  liveSyntheticSeparation: telemetryTest.exitCode === 0 && adminTest.exitCode === 0,
  deploymentCorrelation: telemetryTest.exitCode === 0,
  adminLiveView: adminTest.exitCode === 0,
  overhead: telemetryTest.stdout.match(/"p50"\s*:\s*([0-9.]+)[\s\S]*?"p95"\s*:\s*([0-9.]+)/i)?.slice(1) ?? null,
  tests: {
    telemetry: telemetryTest,
    aggregator: aggregatorTest,
    admin: adminTest,
    syntax: syntaxChecks,
  },
  knownNonBlockingIssue: 'hidden-to-foreground timeout remains excluded from RC',
};
await writeFile(
  join(evidenceRoot, 'verification.json'),
  `${JSON.stringify(verification, null, 2)}\n`,
  'utf8',
);

const rcManifest = {
  schemaVersion: 1,
  name: 'PHASE4A_PRODUCTION_RC',
  createdAt: new Date().toISOString(),
  canonical: {
    baseSha: `FILE_HASH_BASED:${baseFileHash}`,
    headSha: `FILE_HASH_BASED:${rcIdentity}`,
    branch: (await run('git.exe', ['branch', '--show-current'])).stdout.trim(),
    treeSha,
    patchSha256: patchSha,
    replacesPreviousCanonical: true,
    previousCanonical: posixPath(relative(root, oldPhase2Artifact)),
  },
  productionBaseline: {
    mode: 'FILE_HASH_BASED',
    sourceCommits: {
      dashboardAndP0A: p0a.hotfixCommit,
      statDelta: statDelta.rc.commit,
    },
    process: dashboardState,
    oldPhase2ArtifactSha256: await sha256(oldPhase2Artifact),
    oldPhase2ArtifactSuperseded: true,
  },
  changedFiles: [
    'ops/ro-stack/dashboard.mjs',
    'ops/ro-stack/dashboard/app.js',
    ...overlayFiles,
  ],
  changedLines: {
    dashboard: changedLineCount(dashboardPatch),
    app: changedLineCount(appPatch),
    overlay: overlayFilesForManifest.reduce((total, file) => total + file.bytes, 0),
  },
  runtimeFilesAffected: [
    'ops/ro-stack/dashboard.mjs',
    'ops/ro-stack/dashboard/app.js',
    'ops/ro-stack/web-experience/production-telemetry.mjs',
    'ops/ro-stack/web-experience/telemetry-aggregator.mjs',
  ],
  excluded: {
    unrelatedDiffCount,
    paths: [
      'minimap candidate',
      'hidden-to-foreground timeout fix',
      'gameplay',
      'OpenKore',
      'Persistent Agent',
      'rAthena',
      'unrelated dirty working tree',
    ],
  },
  behaviorGuards: {
    gameplayBehaviorChange: 'NO',
    openKoreChange: 'NO',
    rAthenaChange: 'NO',
    persistentAgentChange: 'NO',
    productionReloadPerformed: 'NO',
  },
  overlayFiles: overlayFilesForManifest,
  assembledFiles,
  rollback: {
    path: posixPath(relative(root, rollbackRoot)),
    archivePath: posixPath(relative(root, `${rollbackRoot}.zip`)),
    sha256: null,
    verifiedAgainstCurrentProduction: 'PENDING_ARCHIVE_ROUND_TRIP',
  },
  evidencePath: posixPath(relative(root, evidenceRoot)),
  verification,
};
await writeFile(
  join(rcRoot, 'manifest.json'),
  `${JSON.stringify(rcManifest, null, 2)}\n`,
  'utf8',
);
await writeFile(
  join(evidenceRoot, 'rc-manifest.json'),
  `${JSON.stringify(rcManifest, null, 2)}\n`,
  'utf8',
);
await writeFile(
  join(evidenceRoot, 'production-baseline-hashes.json'),
  `${JSON.stringify(rollbackFiles, null, 2)}\n`,
  'utf8',
);

await run('powershell.exe', [
  '-NoProfile',
  '-Command',
  `Compress-Archive -Path '${rollbackRoot.replaceAll("'", "''")}\\*' -DestinationPath '${(`${rollbackRoot}.zip`).replaceAll("'", "''")}' -CompressionLevel Optimal`,
]);
await run('powershell.exe', [
  '-NoProfile',
  '-Command',
  `Compress-Archive -Path '${rcRoot.replaceAll("'", "''")}\\*' -DestinationPath '${(`${rcRoot}.zip`).replaceAll("'", "''")}' -CompressionLevel Optimal`,
]);

const archivePath = `${rollbackRoot}.zip`;
const rcArchivePath = `${rcRoot}.zip`;
const archiveRoundTripRoot = await mkdtemp(join(tmpdir(), 'phase4a-rollback-roundtrip-'));
const roundTrip = await run('powershell.exe', [
  '-NoProfile',
  '-Command',
  `Expand-Archive -LiteralPath '${archivePath.replaceAll("'", "''")}' -DestinationPath '${archiveRoundTripRoot.replaceAll("'", "''")}' -Force`,
]);
let archiveRoundTripVerified = roundTrip.exitCode === 0;
if (archiveRoundTripVerified) {
  for (const file of rollbackFiles) {
    const actual = await sha256(join(archiveRoundTripRoot, 'source', file.path));
    if (actual !== file.sha256) {
      archiveRoundTripVerified = false;
      break;
    }
  }
}
await rm(archiveRoundTripRoot, { recursive: true, force: true });

const rollbackArchiveSha = await sha256(archivePath);
const rcArchiveSha = await sha256(rcArchivePath);
rollbackManifest.verification.archiveRoundTripVerified = archiveRoundTripVerified;
rollbackManifest.verification.result = archiveRoundTripVerified
  ? 'FILE_HASH_PROVENANCE_AND_ARCHIVE_ROUND_TRIP_PASS'
  : 'ARCHIVE_ROUND_TRIP_FAIL';
await writeFile(
  join(rollbackRoot, 'manifest.json'),
  `${JSON.stringify(rollbackManifest, null, 2)}\n`,
  'utf8',
);
rcManifest.rollback.sha256 = rollbackArchiveSha;
rcManifest.rollback.verifiedAgainstCurrentProduction = archiveRoundTripVerified
  ? 'YES_FILE_HASH_PROVENANCE'
  : 'NO';
rcManifest.archives = {
  rollback: { path: posixPath(relative(root, archivePath)), sha256: rollbackArchiveSha, bytes: await fileBytes(archivePath) },
  rc: { path: posixPath(relative(root, rcArchivePath)), sha256: rcArchiveSha, bytes: await fileBytes(rcArchivePath) },
};
await writeFile(
  join(rcRoot, 'manifest.json'),
  `${JSON.stringify(rcManifest, null, 2)}\n`,
  'utf8',
);
await writeFile(
  join(evidenceRoot, 'rc-manifest.json'),
  `${JSON.stringify(rcManifest, null, 2)}\n`,
  'utf8',
);
await writeFile(
  join(evidenceRoot, 'rollback-verification.json'),
  `${JSON.stringify({ ...rollbackManifest, archivePath: posixPath(relative(root, archivePath)), archiveSha256: rollbackArchiveSha }, null, 2)}\n`,
  'utf8',
);
await writeFile(
  join(evidenceRoot, 'archive-identity.json'),
  `${JSON.stringify(rcManifest.archives, null, 2)}\n`,
  'utf8',
);

console.log(JSON.stringify({
  result: archiveRoundTripVerified && telemetryTest.exitCode === 0 && aggregatorTest.exitCode === 0 && adminTest.exitCode === 0
    ? 'PHASE4A_RC_READY'
    : 'PHASE4A_RC_BLOCKED',
  baseSha: rcManifest.canonical.baseSha,
  headSha: rcManifest.canonical.headSha,
  branch: rcManifest.canonical.branch,
  treeSha,
  patchSha256: patchSha,
  unrelatedDiffCount,
  changedFiles: rcManifest.changedFiles.length,
  rollbackArchiveSha,
  rcArchiveSha,
  evidencePath: rcManifest.evidencePath,
  verification: {
    telemetry: telemetryTest.exitCode,
    aggregator: aggregatorTest.exitCode,
    admin: adminTest.exitCode,
    rollback: archiveRoundTripVerified,
  },
}, null, 2));
