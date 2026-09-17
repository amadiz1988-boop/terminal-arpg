#!/usr/bin/env node
// Bounded, non-interactive acceptance harness for the canonical map-only
// lifecycle actions (map-stop / map-start / map-restart) in
// ops/ro-stack/ro-stack.ps1.
//
// LIFECYCLE ACCEPTANCE RULE (recorded here as the lifecycle test documentation):
//   For server/runtime lifecycle acceptance, do NOT use raw interactive
//   long-running shell execution as the acceptance authority. Use a bounded
//   harness + independent state observation (process table, port probes,
//   state.json, bounded log markers) + one structured result. The lifecycle
//   command's own stdout is evidence, never the verdict.
//
// Usage (isolated acceptance; never production):
//   node scripts/run-ro-stack-map-lifecycle-acceptance.mjs \
//     --root <isolated-project-root> --action map-restart [--timeout 60000]
//
// Deterministic self-test of this harness framework:
//   node scripts/run-ro-stack-map-lifecycle-acceptance.mjs --self-test

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ACTIONS = new Set(['map-stop', 'map-start', 'map-restart']);
const MAP_LOG_LINK_MARKER = 'Successfully logged on to Char Server';

// Central timing relationship. The canonical lifecycle bounds map readiness at
// $mapStartTimeoutSeconds = 120 in ops/ro-stack/ro-stack.ps1. The harness must
// never declare ACCEPTANCE_TIMEOUT while the canonical lifecycle is still
// legitimately waiting, so the harness bound is canonical + reporting grace.
const CANONICAL_READINESS_TIMEOUT_MS = 120000;
const HARNESS_REPORTING_GRACE_MS = 15000;
const DEFAULT_HARNESS_TIMEOUT_MS = CANONICAL_READINESS_TIMEOUT_MS + HARNESS_REPORTING_GRACE_MS;

function assertTimeoutRelationship(canonicalMs, harnessMs) {
  if (!(harnessMs > canonicalMs)) {
    throw new Error(
      `HARNESS_TIMEOUT_BELOW_CANONICAL_READINESS: harness ${harnessMs}ms must exceed canonical readiness ${canonicalMs}ms`,
    );
  }
  return true;
}

function parseArgs(argv) {
  const options = {
    root: process.cwd(),
    action: null,
    timeoutMs: DEFAULT_HARNESS_TIMEOUT_MS,
    canonicalReadinessMs: CANONICAL_READINESS_TIMEOUT_MS,
    callerGraceMs: 20000,
    pollMs: 120,
    jsonOut: null,
    script: null,
    command: null,
    fixture: null,
    selfTest: false,
    killStuckChild: false,
    scenario: '',
    allowShortTimeout: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === '--root') options.root = next();
    else if (arg === '--action') options.action = next();
    else if (arg === '--timeout') options.timeoutMs = Number(next());
    else if (arg === '--canonical-readiness') options.canonicalReadinessMs = Number(next());
    else if (arg === '--caller-grace') options.callerGraceMs = Number(next());
    else if (arg === '--json') options.jsonOut = next();
    else if (arg === '--script') options.script = next();
    else if (arg === '--command') options.command = next();
    else if (arg === '--fixture') options.fixture = next();
    else if (arg === '--kill-stuck-child') options.killStuckChild = true;
    else if (arg === '--self-test') options.selfTest = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

function readPorts(configPath) {
  const text = readFileSync(configPath, 'utf8');
  const port = (name) => {
    const match = text.match(new RegExp(`${name}\\s*=\\s*(\\d+)`));
    if (!match) throw new Error(`stack.config.psd1 is missing ${name}`);
    return Number(match[1]);
  };
  return { login: port('LoginPort'), character: port('CharacterPort'), map: port('MapPort') };
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function processAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// PASSIVE listener observation. This reads the OS listener table only and
// never opens a TCP connection to login/char/map. Active probes would be
// counted by rAthena's per-IP connect_check (src/common/socket.cpp:503) and
// can flag the observer's own IP as DDoS (ddos_count=10 within
// ddos_interval=3000ms), corrupting the very handshake being measured.
function readListenerTable(ports) {
  const list = [ports.login, ports.character, ports.map];
  const script = `$ports=@(${list.join(',')});$out=@();foreach($p in $ports){$out+=("$p=" + [int](@(Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue).Count -gt 0))};$out -join ';'`;
  const result = { login: false, character: false, map: false };
  try {
    const text = execFileSync(
      'powershell',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout: 15000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    ).toString();
    for (const pair of text.split(';')) {
      const [portText, value] = pair.trim().split('=');
      const port = Number(portText);
      const listening = value === '1';
      if (port === ports.login) result.login = listening;
      else if (port === ports.character) result.character = listening;
      else if (port === ports.map) result.map = listening;
    }
  } catch {
    // Leave defaults false on failure; the caller's timeout/assertions apply.
  }
  return result;
}

function countIsoMapProcesses(root) {
  const script =
    "(Get-Process map-server -ErrorAction SilentlyContinue | Where-Object { $_.Path -like ('*' + $env:ISO_ROOT + '*') }).Count";
  try {
    const out = execFileSync(
      'powershell',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      {
        timeout: 15000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, ISO_ROOT: root },
      },
    )
      .toString()
      .trim();
    return Number(out) || 0;
  } catch {
    return -1;
  }
}

function processAncestry(pid) {
  const script = `$p=${pid};$chain=@();while($p -and $chain.Count -lt 12){$proc=Get-CimInstance Win32_Process -Filter "ProcessId=$p" -ErrorAction SilentlyContinue;if(-not $proc){break};$chain+=$proc.ProcessId;$p=$proc.ParentProcessId};$chain -join ','`;
  try {
    return execFileSync(
      'powershell',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout: 15000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
    )
      .toString()
      .trim();
  } catch {
    return '';
  }
}

// Observation layer. `real` mode reads the actual isolated runtime; `fixture`
// mode reads the harness self-test fixture, so the framework itself is
// deterministically testable without servers.
function createObserver(options) {
  const fixture = options.fixture;
  const statePath = fixture ? join(fixture, 'state.json') : join(options.root, '.local', 'ro-stack', 'state.json');
  const readPortsPassive = (ports) => {
    if (fixture) {
      const state = readJson(statePath);
      const table = state && state.ports ? state.ports : {};
      return {
        login: Boolean(table[String(ports.login)]),
        character: Boolean(table[String(ports.character)]),
        map: Boolean(table[String(ports.map)]),
      };
    }
    return readListenerTable(ports);
  };
  return {
    statePath,
    readState: () => readJson(statePath),
    readPortsPassive,
    alive: (pid) => {
      if (fixture) {
        const state = readJson(statePath);
        if (state && Array.isArray(state.alivePids)) return state.alivePids.includes(pid);
        return Boolean(state && state.processes && state.processes.some((entry) => entry.id === pid));
      }
      return processAlive(pid);
    },
    mapProcessCount: () => {
      if (fixture) {
        const state = readJson(statePath);
        return state && Number.isFinite(state.mapProcessCount) ? state.mapProcessCount : 0;
      }
      return countIsoMapProcesses(options.root);
    },
    mapCharConnected: (mapEntry) => {
      if (fixture) {
        const state = readJson(statePath);
        return Boolean(state && state.mapCharConnected);
      }
      // Server-side evidence only: the map-server's own char-login marker.
      if (!mapEntry || !mapEntry.stdout || !existsSync(mapEntry.stdout)) return false;
      try {
        return readFileSync(mapEntry.stdout, 'utf8').includes(MAP_LOG_LINK_MARKER);
      } catch {
        return false;
      }
    },
  };
}

function snapshot(observer, ports, portState, extra = {}) {
  const state = observer.readState();
  const entries = state && Array.isArray(state.processes) ? state.processes : [];
  const find = (name) => entries.find((entry) => entry.name === name) || null;
  const mapEntry = find('map');
  return {
    loginPid: find('login') ? find('login').id : null,
    charPid: find('char') ? find('char').id : null,
    mapPid: mapEntry ? mapEntry.id : null,
    mapEntry,
    mapCharConnected: observer.mapCharConnected(mapEntry),
    trackedNames: entries.map((entry) => entry.name),
    ports: portState || observer.readPortsPassive(ports),
    ...extra,
  };
}

function expectedReached(action, before, after) {
  if (!after) return false;
  const loginKept = after.loginPid === before.loginPid;
  const charKept = after.charPid === before.charPid;
  if (!loginKept || !charKept) return false;
  if (action === 'map-stop') return after.mapPid === null && after.ports.map === false;
  // Start/restart are not complete until the map server is listening AND
  // logged on to char-server. Sampling success before the canonical readiness
  // wait finishes produces a false "caller did not exit" reading.
  return (
    after.mapPid !== null &&
    after.mapPid !== before.mapPid &&
    after.ports.map === true &&
    after.mapCharConnected === true
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runAcceptance(options) {
  // Real acceptance may not fail before the canonical lifecycle's own bound.
  if (!options.fixture && !options.allowShortTimeout) {
    assertTimeoutRelationship(options.canonicalReadinessMs, options.timeoutMs);
  }
  const ports = options.fixture
    ? { login: 6902, character: 6123, map: 5123 }
    : readPorts(join(options.root, 'ops', 'ro-stack', 'stack.config.psd1'));
  const observer = createObserver(options);
  const command = options.command || 'powershell';
  const action = options.action;
  const spawnArgs = options.command
    ? [options.script, action]
    : [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        options.script,
        action,
      ];

  const startedAt = Date.now();
  const before = snapshot(observer, ports, observer.readPortsPassive(ports));

  const child = spawn(command, spawnArgs, {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env, FIXTURE_DIR: options.fixture || '', FIXTURE_SCENARIO: options.scenario || '' },
  });
  let childStdout = '';
  let childStderr = '';
  child.stdout.on('data', (chunk) => {
    childStdout += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    childStderr += chunk.toString();
  });
  let childExit = null;
  child.on('exit', (code, signal) => {
    childExit = { code, signal, at: Date.now() };
  });

  let mapPortClosedObserved = false;
  let mapPortReopenedObserved = false;
  let sawClosed = false;
  let finalState = null;
  let stateReachedAt = null;

  const deadline = startedAt + options.timeoutMs;
  while (Date.now() < deadline) {
    const portState = observer.readPortsPassive(ports);
    const listen = portState.map;
    if (!listen) sawClosed = true;
    if (sawClosed && listen) mapPortReopenedObserved = true;
    if (!listen) mapPortClosedObserved = true;

    const after = snapshot(observer, ports, portState);
    if (expectedReached(action, before, after)) {
      finalState = after;
      stateReachedAt = Date.now();
      break;
    }
    await sleep(options.pollMs);
  }

  let callerExitObserved = false;
  let callerExitCode = null;
  if (stateReachedAt !== null) {
    const graceDeadline = Date.now() + options.callerGraceMs;
    while (Date.now() < graceDeadline && !childExit) await sleep(50);
  }
  if (childExit) {
    callerExitObserved = true;
    callerExitCode = childExit.code;
  }

  // Safety (Phase 6): never broad-kill. Only terminate the exact invocation we
  // created, and only when no successfully started map-server is a descendant
  // of it (proven via process ancestry).
  let childTerminated = false;
  if (!callerExitObserved && child.pid) {
    if (options.killStuckChild) {
      const afterState = observer.readState();
      const mapPid = afterState && afterState.processes
        ? (afterState.processes.find((entry) => entry.name === 'map') || {}).id
        : null;
      let safe = true;
      if (options.fixture) {
        safe = true;
      } else if (mapPid) {
        const chain = processAncestry(mapPid).split(',').map((value) => Number(value.trim()));
        safe = !chain.includes(child.pid) && mapPid !== child.pid;
      }
      if (safe) {
        try {
          child.kill();
          childTerminated = true;
        } catch {
          childTerminated = false;
        }
      }
    }
  }

  const completedAt = Date.now();
  const after = finalState || snapshot(observer, ports, observer.readPortsPassive(ports));
  const mapProcessCount = observer.mapProcessCount();
  const mapCharConnected = after.mapCharConnected;

  const assertions = {
    loginPidPreserved: after.loginPid === before.loginPid,
    charPidPreserved: after.charPid === before.charPid,
    mapPidReplaced:
      action === 'map-stop'
        ? after.mapPid === null
        : after.mapPid !== null && after.mapPid !== before.mapPid,
    mapTracked: action === 'map-stop' ? after.mapPid === null : after.mapPid !== null,
    portCloseOpen:
      action === 'map-restart'
        ? sawClosed && after.ports.map === true && mapPortReopenedObserved
        : action === 'map-stop'
          ? sawClosed && after.ports.map === false
          : after.ports.map === true,
    mapCharReconnect: action === 'map-start' || action === 'map-restart' ? mapCharConnected : true,
    noDuplicateMap: mapProcessCount <= 1,
  };

  let failureCode = null;
  if (stateReachedAt === null) {
    failureCode =
      callerExitObserved && callerExitCode !== 0 ? 'CALLER_EXIT_NONZERO' : 'ACCEPTANCE_TIMEOUT';
  } else if (!callerExitObserved) {
    failureCode = 'LIFECYCLE_ACTION_SUCCEEDED_BUT_CALLER_DID_NOT_EXIT';
  } else if (Object.values(assertions).some((value) => value !== true)) {
    failureCode = 'ASSERTION_FAILED';
  } else if (callerExitCode !== 0) {
    failureCode = 'CALLER_EXIT_NONZERO';
  }

  return {
    action,
    mode: options.fixture ? 'fixture' : 'real',
    startedAt: new Date(startedAt).toISOString(),
    completedAt: new Date(completedAt).toISOString(),
    durationMs: completedAt - startedAt,
    caller: {
      pid: child.pid,
      exitObserved: callerExitObserved,
      exitCode: callerExitCode,
      timedOut: stateReachedAt === null,
      terminatedByHarness: childTerminated,
      stdout: childStdout.trim(),
      stderr: childStderr.trim(),
    },
    before: {
      loginPid: before.loginPid,
      charPid: before.charPid,
      mapPid: before.mapPid,
      ports: before.ports,
    },
    observations: {
      mapPortClosedObserved,
      mapPortReopenedObserved,
    },
    after: {
      loginPid: after.loginPid,
      charPid: after.charPid,
      mapPid: after.mapPid,
      ports: after.ports,
      mapCharConnected,
      mapProcessCount,
      trackedNames: after.trackedNames,
    },
    assertions,
    result: failureCode === null ? 'PASS' : 'FAIL',
    failureCode,
  };
}

// 鈹€鈹€ Deterministic harness self-test (fixture mode, no servers) 鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€鈹€
function writeFixtureScript(dir) {
  const scriptPath = join(dir, 'fake-lifecycle.mjs');
  writeFileSync(
    scriptPath,
    `import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const dir = process.env.FIXTURE_DIR;
const statePath = join(dir, 'state.json');
const read = () => JSON.parse(readFileSync(statePath, 'utf8'));
const write = (state) => writeFileSync(statePath, JSON.stringify(state));
const action = process.argv[2];
const toMap = (state, id) => { state.processes = state.processes.filter((e) => e.name !== 'map'); state.processes.push({ name: 'map', id }); state.ports['5123'] = true; state.mapCharConnected = true; state.mapProcessCount = 1; };
const dropMap = (state) => { state.processes = state.processes.filter((e) => e.name !== 'map'); state.ports['5123'] = false; state.mapCharConnected = false; state.mapProcessCount = 0; };
const scenario = process.env.FIXTURE_SCENARIO;
if (scenario === 'nonzero') process.exit(3);
if (scenario === 'hang') { await new Promise((r) => setTimeout(r, 300000)); }
if (scenario === 'no-state') process.exit(0);
if (scenario === 'slow') {
  const s = read();
  s.processes = s.processes.filter((e) => e.name !== 'map');
  s.processes.push({ name: 'map', id: 70009 });
  s.ports['5123'] = true; s.mapCharConnected = false; s.mapProcessCount = 1; write(s);
  await new Promise((r) => setTimeout(r, 1200));
  const s2 = read(); s2.mapCharConnected = true; write(s2);
  await new Promise((r) => setTimeout(r, 800));
  process.exit(0);
}
const state = read();
if (action === 'map-stop') dropMap(state);
else if (action === 'map-start') toMap(state, 70001);
else { dropMap(state); write(state); await new Promise((r) => setTimeout(r, 2500)); toMap(state, 70002); }
write(state);
if (scenario === 'no-exit') { await new Promise((r) => setTimeout(r, 300000)); }
process.exit(0);
`,
  );
  return scriptPath;
}

function baseFixture() {
  return {
    startedAt: 1,
    processes: [
      { name: 'login', id: 1001, stdout: '', stderr: '' },
      { name: 'char', id: 1002, stdout: '', stderr: '' },
      { name: 'map', id: 1003, stdout: '', stderr: '' },
    ],
    ports: { '6902': true, '6123': true, '5123': true },
    alivePids: [1001, 1002, 1003],
    mapCharConnected: true,
    mapProcessCount: 1,
  };
}

async function selfTest() {
  const cases = [
    { name: 'map-stop-ok', action: 'map-stop', scenario: 'ok', expect: 'PASS' },
    { name: 'map-start-ok', action: 'map-start', scenario: 'ok', expect: 'PASS' },
    { name: 'map-restart-ok', action: 'map-restart', scenario: 'ok', expect: 'PASS' },
    { name: 'nonzero-exit', action: 'map-start', scenario: 'nonzero', expect: 'FAIL', failureCode: 'CALLER_EXIT_NONZERO' },
    { name: 'hanging-child', action: 'map-start', scenario: 'hang', expect: 'FAIL', failureCode: 'ACCEPTANCE_TIMEOUT', timeoutMs: 1500 },
    { name: 'state-never-reached', action: 'map-start', scenario: 'no-state', expect: 'FAIL', failureCode: 'ACCEPTANCE_TIMEOUT', timeoutMs: 1500 },
    { name: 'caller-no-exit', action: 'map-start', scenario: 'no-exit', expect: 'FAIL', failureCode: 'LIFECYCLE_ACTION_SUCCEEDED_BUT_CALLER_DID_NOT_EXIT', callerGraceMs: 1500 },
    // Regression for the premature-success defect: the caller legitimately
    // keeps running while readiness (map<->char link) is still completing.
    // The harness must not declare a false caller-non-exit.
    { name: 'slow-caller-still-completes', action: 'map-start', scenario: 'slow', expect: 'PASS', callerGraceMs: 5000 },
  ];
  let passed = 0;
  const results = [];
  for (const testCase of cases) {
    const dir = mkdtempSync(join(tmpdir(), 'oms-'));
    const fixture = join(dir, 'fixture');
    mkdirSync(fixture, { recursive: true });
    writeFileSync(join(fixture, 'state.json'), JSON.stringify(baseFixture()));
    const script = writeFixtureScript(dir);
    const result = await runAcceptance({
      root: dir,
      action: testCase.action,
      fixture,
      script,
      scenario: testCase.scenario,
      command: process.execPath,
      timeoutMs: testCase.timeoutMs || 6000,
      callerGraceMs: testCase.callerGraceMs || 1500,
      pollMs: 60,
      killStuckChild: true,
      jsonOut: null,
    });
    const ok = result.result === testCase.expect && (!testCase.failureCode || result.failureCode === testCase.failureCode);
    if (ok) passed += 1;
    results.push({ case: testCase.name, result: result.result, failureCode: result.failureCode, ok });
    rmSync(dir, { recursive: true, force: true });
  }

  // Synthetic timing-relationship regressions (deterministic, no child processes).
  let defaultOk = false;
  try {
    defaultOk = assertTimeoutRelationship(CANONICAL_READINESS_TIMEOUT_MS, DEFAULT_HARNESS_TIMEOUT_MS);
  } catch {
    defaultOk = false;
  }
  if (defaultOk) passed += 1;
  results.push({
    case: 'harness-timeout-exceeds-canonical-readiness',
    result: defaultOk ? 'PASS' : 'FAIL',
    failureCode: defaultOk ? null : 'HARNESS_TIMEOUT_BELOW_CANONICAL_READINESS',
    ok: defaultOk,
  });

  let rejectsOk = false;
  try {
    assertTimeoutRelationship(CANONICAL_READINESS_TIMEOUT_MS, 60000);
    rejectsOk = false;
  } catch {
    rejectsOk = true;
  }
  if (rejectsOk) passed += 1;
  results.push({
    case: 'rejects-60s-real-timeout',
    result: rejectsOk ? 'PASS' : 'FAIL',
    failureCode: rejectsOk ? null : 'GUARD_DID_NOT_REJECT_60S',
    ok: rejectsOk,
  });

  // Passive-observer regressions: prove the harness never opens TCP
  // connections to observed ports (rAthena connect_check counts those).
  let passiveProbeOk = false;
  let passiveProbeDetail = '';
  try {
    const selfSource = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    // Tokens are split so this assertion's own source never contains them.
    const forbidden = ['Tcp' + 'Client', 'Connect' + 'Async', 'probeTcp' + 'Port'];
    const found = forbidden.filter((token) => selfSource.includes(token));
    passiveProbeOk = found.length === 0;
    passiveProbeDetail = found.join(',');
  } catch {
    passiveProbeOk = false;
  }
  if (passiveProbeOk) passed += 1;
  results.push({
    case: 'passive-observer-no-active-tcp-probe',
    result: passiveProbeOk ? 'PASS' : 'FAIL',
    failureCode: passiveProbeOk ? null : `ACTIVE_TCP_PROBE_PRESENT:${passiveProbeDetail}`,
    ok: passiveProbeOk,
  });

  let passiveTableOk = false;
  try {
    const selfSource = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    passiveTableOk =
      selfSource.includes('function readListenerTable') &&
      selfSource.includes('Get-NetTCPConnection -State Listen');
  } catch {
    passiveTableOk = false;
  }
  if (passiveTableOk) passed += 1;
  results.push({
    case: 'passive-observer-reads-listener-table',
    result: passiveTableOk ? 'PASS' : 'FAIL',
    failureCode: passiveTableOk ? null : 'LISTENER_TABLE_OBSERVER_MISSING',
    ok: passiveTableOk,
  });

  const total = cases.length + 4;
  console.log(JSON.stringify({ selfTest: 'COMPLETE', passed, total, results }, null, 2));
  return passed === total;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.selfTest) {
    const ok = await selfTest();
    process.exit(ok ? 0 : 1);
  }
  if (!ACTIONS.has(options.action)) {
    throw new Error('--action must be one of map-stop, map-start, map-restart');
  }
  if (!options.script) {
    options.script = join(options.root, 'ops', 'ro-stack', 'ro-stack.ps1');
  }
  if (!existsSync(options.script)) throw new Error(`lifecycle script not found: ${options.script}`);
  const result = await runAcceptance(options);
  if (options.jsonOut) {
    writeFileSync(options.jsonOut, JSON.stringify(result, null, 2));
  }
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.result === 'PASS' ? 0 : 1);
}

main().catch((error) => {
  console.error(`HARNESS_ERROR: ${error.message}`);
  process.exit(2);
});
