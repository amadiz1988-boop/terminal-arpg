import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

const origin = process.env.PHASE4A_CANARY_ORIGIN ?? 'http://127.0.0.1:8788';
const account = process.env.PHASE4A_CANARY_ACCOUNT ?? 'gate2_01';
const accountId = Number(process.env.PHASE4A_CANARY_ACCOUNT_ID ?? 2000021);
const minimumMinimap = Number(process.env.PHASE4A_CANARY_MINIMAP ?? 100);
const fixture = JSON.parse(
  await readFile('.local/ro-stack/multiplayer-test-v2-credentials.json', 'utf8'),
);
const evidenceRoot = '.local/ro-stack/evidence/WEB_EXPERIENCE_PHASE4A_RC_CLOSURE';
await mkdir(evidenceRoot, { recursive: true });
const health = async () => await fetch('http://127.0.0.1:8788/api/internal/health').then((r) => r.json());
const adminSummary = async () => await fetch('http://127.0.0.1:8788/api/admin/web-experience/summary?window=1h').then((r) => r.json());
const telemetryFilePath = async () => {
  const currentHealth = await health();
  const configured = String(
    currentHealth.monitoring?.webExperienceTelemetry?.rollingFilePath ??
      '.local/ro-stack/dashboard/web-experience-telemetry.ndjson',
  );
  return configured.replace(/\.ndjson$/i, `-${new Date().toISOString().slice(0, 10)}.ndjson`);
};
const telemetryPath = await telemetryFilePath();
const initialTelemetryBytes = await stat(telemetryPath).then((value) => value.size).catch(() => 0);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const profile = await mkdtemp(join(tmpdir(), 'phase4a-production-canary-'));
const debugPort = 19840 + Math.floor(Math.random() * 120);
const browser = spawn(
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, 'about:blank',
  ],
  { windowsHide: true },
);

let socket;
try {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok) break;
    } catch {}
    if (attempt === 79) throw new Error('Chrome debugging endpoint unavailable');
    await delay(100);
  }
  const target = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json());
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let nextId = 0;
  const pending = new Map();
  const browserErrors = [];
  const browserWarnings = [];
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
    if (message.method === 'Runtime.exceptionThrown')
      browserErrors.push(message.params?.exceptionDetails?.text ?? 'runtime error');
    if (message.method === 'Log.entryAdded' && message.params?.entry?.level === 'error') {
      const text = message.params.entry.text ?? '';
      if (/Failed to load resource: the server responded with a status of (?:404|429)/.test(text))
        browserWarnings.push(text);
      else browserErrors.push(text);
    }
  };
  const call = (method, params = {}) => new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.result?.exceptionDetails) throw new Error(result.result.exceptionDetails.text);
    return result.result?.result?.value;
  };
  const waitFor = async (expression, timeoutMs = 45_000) => {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      if (await evaluate(expression)) return;
      await delay(50);
    }
    throw new Error(`browser condition timed out: ${expression}`);
  };
  await call('Runtime.enable');
  await call('Log.enable');
  await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
  });
  await call('Page.navigate', { url: origin });
  await waitFor("document.querySelector('#loginServerStatus')?.textContent === '伺服器正常'");
  await evaluate(`(() => {
    document.querySelector('#username').value = ${JSON.stringify(account)};
    document.querySelector('#password').value = ${JSON.stringify(fixture.password)};
    document.querySelector('#loginForm').requestSubmit();
  })()`);
  await waitFor("!document.querySelector('#characterSelectForm').classList.contains('hidden')", 60_000);
  await evaluate("document.querySelector('#characterSelectForm').requestSubmit()");
  await waitFor("!document.querySelector('#game').classList.contains('hidden')", 60_000);
  await waitFor("document.querySelector('#name')?.textContent.trim().length > 0", 60_000);
  await waitFor("document.querySelector('#start') && document.querySelector('#stop')", 30_000);
  const sessionTelemetry = await evaluate(`({
    enabled: window.webExperienceTelemetry?.enabled ?? null,
    gameHidden: document.querySelector('#game').classList.contains('hidden'),
    name: document.querySelector('#name')?.textContent.trim(),
  })`);
  const actionResults = { automationStart: [], automationStop: [], questOpen: [], inventoryOpen: [] };
  const clickAutomation = async (action) => {
    const selector = action === 'start' ? '#start' : '#stop';
    const expected = action === 'start' ? '掛機中' : '已停止';
    await waitFor(`!document.querySelector(${JSON.stringify(selector)})?.disabled`, 30_000);
    const startedAt = Date.now();
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await waitFor(`document.querySelector('#status')?.textContent === ${JSON.stringify(expected)}`, 45_000);
    await delay(150);
    return { action, visibleMs: Date.now() - startedAt };
  };
  await waitFor("document.querySelector('#start') && document.querySelector('#stop') && (!document.querySelector('#start').disabled || !document.querySelector('#stop').disabled)", 60_000);
  let running = await evaluate("document.querySelector('#stop') && !document.querySelector('#stop').disabled");
  for (let index = 0; index < 10; index += 1) {
    if (running) {
      actionResults.automationStop.push(await clickAutomation('stop'));
      running = false;
    }
    actionResults.automationStart.push(await clickAutomation('start'));
    running = true;
    actionResults.automationStop.push(await clickAutomation('stop'));
    running = false;
  }
  const tabAction = async (tab, bucket) => {
    await evaluate("document.querySelector('[data-tab=\"hunt\"]')?.click()");
    await delay(120);
    const startedAt = Date.now();
    await evaluate(`document.querySelector('[data-tab=${JSON.stringify(tab)}]')?.click()`);
    await delay(650);
    actionResults[bucket].push({ tab, visibleMs: Date.now() - startedAt });
  };
  for (let index = 0; index < 20; index += 1) await tabAction('quests', 'questOpen');
  for (let index = 0; index < 20; index += 1) await tabAction('inventory', 'inventoryOpen');
  await evaluate("document.querySelector('[data-tab=\"hunt\"]')?.click(); reportWebPresence('COMBAT_PAGE')");
  const minimapStartedAt = Date.now();
  let latestHealth = await health();
  let minimapRunning = false;
  try {
    await clickAutomation('start');
    minimapRunning = true;
    const minimapDeadline = Date.now() + Math.max(150_000, minimumMinimap * 2_500);
    while (Date.now() < minimapDeadline) {
      await evaluate('reportWebPresence(ObservationInterest.COMBAT_PAGE)');
      latestHealth = await health();
      const liveSummary = await adminSummary();
      const minimapCount = Number(
        liveSummary.actions?.find((entry) => entry.actionId === 'minimap_marker_update')?.metrics?.count ?? 0,
      );
      if (minimapCount >= minimumMinimap) break;
      await delay(5_000);
    }
  } finally {
    if (minimapRunning) await clickAutomation('stop');
  }
  const finalHealth = await health();
  const summary = await adminSummary();
  const actionCounts = Object.fromEntries(
    (summary.actions ?? []).map((entry) => [entry.actionId, Number(entry.metrics?.count ?? 0)]),
  );
  const finalTelemetryPath = await telemetryFilePath();
  const finalTelemetryBytes = await stat(finalTelemetryPath).then((value) => value.size).catch(() => initialTelemetryBytes);
  const payload = {
    generatedAt: new Date().toISOString(), origin, account, accountId, viewport: '390x844',
    sessionTelemetry, actionResults,
    minimap: {
      target: minimumMinimap,
      received: actionCounts.minimap_marker_update ?? 0,
      accepted: finalHealth.monitoring?.webExperienceTelemetry?.accepted ?? 0,
      elapsedMs: Date.now() - minimapStartedAt,
    },
    actionCounts,
    browserErrors,
    browserWarnings,
    initialTelemetryBytes,
    finalTelemetryBytes,
    telemetryPath,
    finalTelemetryPath,
    health: { before: latestHealth, after: finalHealth },
    adminSummary: summary,
  };
  const output = `${evidenceRoot}/production-canary.json`;
  await writeFile(output, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(JSON.stringify({
    result: payload.minimap.received >= minimumMinimap &&
      (payload.actionCounts.automation_start ?? 0) >= 10 &&
      (payload.actionCounts.automation_stop ?? 0) >= 10 &&
      (payload.actionCounts.quest_open ?? 0) >= 20 &&
      (payload.actionCounts.inventory_open ?? 0) >= 20 &&
      !browserErrors.length &&
      Number(finalHealth.monitoring?.webExperienceTelemetry?.telemetryDropped ?? 0) === 0
      ? 'PHASE4A_PRODUCTION_CANARY_PASS'
      : 'PHASE4A_PRODUCTION_CANARY_FAIL',
    output,
    automationStart: actionResults.automationStart.length,
    automationStop: actionResults.automationStop.length,
    questOpen: actionResults.questOpen.length,
    inventoryOpen: actionResults.inventoryOpen.length,
    minimap: payload.minimap,
    telemetry: finalHealth.monitoring?.webExperienceTelemetry,
    browserErrors: browserErrors.length,
  }, null, 2));
} finally {
  socket?.close();
  browser.kill();
}
