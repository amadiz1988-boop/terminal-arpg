#!/usr/bin/env node
// AUTO_FARM_VALIDATION_SYSTEM_V1 (G8L-93).
//
// Answers two questions from authoritative evidence: does AUTO_FARM work from
// start through long-running operation, and where is the first broken
// transition when it does not. Dry-run is the default; --execute dispatches
// Player commands for the dedicated test character only.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FarmApi } from './lib/player-scenario/farm/api.mjs';
import { CommandLedger } from './lib/player-scenario/farm/command.mjs';
import { createSqlReader, createAuthorityReader, DEFAULT_RUNTIME_ROOT } from './lib/player-scenario/farm/authority.mjs';
import { loadFarmPolicy } from './lib/player-scenario/farm/policy.mjs';
import { probeOpenKoreProcesses, invariantSummary } from './lib/player-scenario/farm/invariants.mjs';
import { SCENARIOS, PROFILES, DEFAULT_TIMEOUTS } from './lib/player-scenario/farm/scenarios.mjs';
import { coverage } from './lib/player-scenario/farm/state-model.mjs';
import { buildArtifact, markdownSummary, ScenarioResult, STATUS, TOOL_VERSION } from './lib/player-scenario/farm/report.mjs';
import { generateSequence, runSequence, shrinkSequence } from './lib/player-scenario/farm/stateful.mjs';
import { createLiveExecutor, LIVE_SUPPORTED } from './lib/player-scenario/farm/stateful-live.mjs';
import { DEDICATED_CHARACTER, ensureDedicatedCharacter } from './lib/player-scenario/farm/fixture.mjs';
import { replayNativeLog } from './lib/player-scenario/farm/replay.mjs';
import { supplyMatrixPlan } from './lib/player-scenario/farm/supply-matrix.mjs';
import { MATRIX_FIXTURE_GAP } from './lib/player-scenario/farm/supply-matrix-fixture.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
// TEST_PLAYER is reserved for the other CI-824 worklines.
const RESERVED_CHAR_IDS = new Set([150105]);

export function parseArgs(argv) {
  const options = { profile: 'preflight', scenario: null, execute: false, json: false, markdown: false,
    origin: process.env.RO_DEMO_ORIGIN ?? 'http://127.0.0.1:8788', credentials: DEDICATED_CHARACTER.credentialsPath,
    out: '.local/ro-stack/auto-farm-validation', seed: null, steps: 30, shrink: false, replay: null, resume: null,
    retryFailed: null, provision: false, soakMs: null, observeMs: null, deathMap: null, crossMapTarget: null,
    sweepProfile: 'smoke', sweepLimit: 4, runtimeRoot: process.env.RO_RUNTIME_ROOT ?? DEFAULT_RUNTIME_ROOT,
    nativeRoot: process.env.RO_RATHENA_ROOT ?? null, allowChar: false, pollMs: 750, keepRunning: false,
    supplyFixture: null, supplyFailureFixture: null, log: null, char: null, supplyPolicy: null, help: false };
  const values = { '--profile': 'profile', '--scenario': 'scenario', '--origin': 'origin', '--credentials': 'credentials',
    '--out': 'out', '--seed': 'seed', '--steps': 'steps', '--replay': 'replay', '--resume': 'resume',
    '--retry-failed': 'retryFailed', '--soak-ms': 'soakMs', '--observe-ms': 'observeMs', '--death-map': 'deathMap',
    '--cross-map-target': 'crossMapTarget', '--sweep-profile': 'sweepProfile', '--sweep-limit': 'sweepLimit',
    '--runtime-root': 'runtimeRoot', '--native-root': 'nativeRoot', '--poll-ms': 'pollMs',
    '--supply-fixture': 'supplyFixture', '--supply-failure-fixture': 'supplyFailureFixture', '--log': 'log',
    '--char': 'char', '--supply-policy': 'supplyPolicy' };
  const flags = { '--execute': 'execute', '--json': 'json', '--markdown': 'markdown', '--shrink': 'shrink',
    '--provision': 'provision', '--allow-char': 'allowChar', '--keep-running': 'keepRunning', '--help': 'help' };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (flags[arg]) { options[flags[arg]] = true; continue; }
    if (!values[arg] || argv[index + 1] === undefined || argv[index + 1].startsWith('--'))
      throw new Error('INVALID_OPTION:' + arg);
    options[values[arg]] = argv[++index];
  }
  for (const key of ['seed', 'steps', 'soakMs', 'observeMs', 'sweepLimit', 'pollMs', 'char'])
    if (options[key] !== null) options[key] = Number(options[key]);
  const knownProfiles = [...Object.keys(PROFILES), 'stateful', 'replay-log'];
  if (!options.scenario && !knownProfiles.includes(options.profile)) throw new Error('UNKNOWN_PROFILE:' + options.profile);
  if (options.profile === 'replay-log' && (!options.log || !Number.isSafeInteger(options.char)))
    throw new Error('REPLAY_LOG_REQUIRES_LOG_AND_CHAR');
  if (options.profile === 'replay-log' && options.execute) throw new Error('REPLAY_LOG_IS_READ_ONLY');
  if (options.scenario && !SCENARIOS[options.scenario]) throw new Error('UNKNOWN_SCENARIO:' + options.scenario);
  if (options.profile === 'stateful' && options.seed === null) options.seed = Date.now() % 2147483647;
  if (!Number.isSafeInteger(options.steps) || options.steps < 1 || options.steps > 1000) throw new Error('INVALID_STEPS');
  if (options.provision && !options.execute) throw new Error('PROVISION_REQUIRES_EXECUTE');
  if ((options.profile === 'supply-matrix' || options.scenario === 'supply-matrix') &&
      (options.provision || options.allowChar || options.keepRunning || options.supplyFixture || options.supplyFailureFixture))
    throw new Error('SUPPLY_MATRIX_REQUIRES_DEDICATED_BASELINE_CLEANUP');
  return options;
}

export function helpText() {
  return [
    'Usage: node scripts/auto-farm-validation.mjs [--profile <name> | --scenario <name>] [options]',
    'Profiles: ' + [...Object.keys(PROFILES), 'stateful', 'replay-log'].join(', '),
    'Scenarios: ' + Object.keys(SCENARIOS).join(', '),
    'Dry-run is the default. --execute dispatches commands for the dedicated test character.',
    'Options: --provision --credentials <path> --seed <n> --steps <n> --shrink --replay <artifact>',
    '         --resume <artifact> --retry-failed <artifact> --soak-ms <ms> --observe-ms <ms>',
    '         --death-map <map> --cross-map-target <map> --sweep-profile smoke|full --sweep-limit <n>',
    '         --out <dir> --json --markdown --origin <url>',
    'Offline: --profile replay-log --log <map.out.log> --char <cid> [--supply-policy <json>]  (read-only historical replay)',
    'Supply A-F: --profile supply-matrix (offline plan, no login); --execute requires an admitted dedicated Native fixture.',
  ].join('\n');
}

function sourceIdentity() {
  try {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain', '--', 'scripts/auto-farm-validation.mjs',
      'scripts/lib/player-scenario/farm'], { cwd: ROOT, encoding: 'utf8' }).trim();
    return dirty ? sha + '+dirty-tool' : sha;
  } catch {
    return null;
  }
}

function acquireLock(dir, charId) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'char-' + charId + '.lock');
  if (existsSync(path)) {
    const holder = JSON.parse(readFileSync(path, 'utf8'));
    let alive = false;
    try { process.kill(holder.pid, 0); alive = true; } catch {}
    if (alive) throw new Error('CHARACTER_LOCKED_BY_PID_' + holder.pid);
  }
  writeFileSync(path, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  return () => { try { unlinkSync(path); } catch {} };
}

function scenarioList(options) {
  if (options.scenario) return [options.scenario];
  if (options.retryFailed) {
    const artifact = JSON.parse(readFileSync(options.retryFailed, 'utf8'));
    return artifact.SCENARIOS.filter((entry) => entry.status === STATUS.FAIL).map((entry) => scenarioKey(entry.id)).filter(Boolean);
  }
  if (options.resume) {
    const artifact = JSON.parse(readFileSync(options.resume, 'utf8'));
    const done = new Set(artifact.SCENARIOS.filter((entry) => entry.status === STATUS.PASS).map((entry) => scenarioKey(entry.id)));
    return (PROFILES[artifact.PROFILE] ?? PROFILES[options.profile] ?? []).filter((name) => !done.has(name));
  }
  return PROFILES[options.profile] ?? ['preflight'];
}

const ID_TO_KEY = { P_preflight: 'preflight', A_core_loop: 'core-loop', A2_start_stop_matrix: 'start-stop',
  B_target_lifecycle: 'target-lifecycle', C_cross_map_start: 'cross-map', D_supply_cycle: 'supply',
  E_supply_failure: 'supply-failure', F_death_recovery: 'death-recovery', G_reconnect: 'reconnect',
  H_map_sweep: 'map-sweep', K_soak: 'soak', S_supply_matrix: 'supply-matrix' };
function scenarioKey(id) { return ID_TO_KEY[id] ?? null; }

async function buildContext(options, ledger) {
  const api = new FarmApi({ origin: options.origin, credentialsPath: resolve(ROOT, options.credentials),
    traceId: 'g8l93-' + Date.now().toString(36) });
  const login = await api.login();
  if (!login.ok) return { blocked: 'LOGIN_FAILED_HTTP_' + login.status };
  const charId = api.charId;
  if (!charId) return { blocked: 'NO_CHARACTER' };
  if (RESERVED_CHAR_IDS.has(charId) && !options.allowChar) return { blocked: 'TEST_PLAYER_RESERVED_FOR_OTHER_WORKLINES' };
  const sql = createSqlReader({ runtimeRoot: options.runtimeRoot });
  const authority = sql.available() ? createAuthorityReader(sql) : null;
  const character = authority ? authority.readCharacter(charId) : null;
  if (options.execute && character && !character.isTest && !options.allowChar) return { blocked: 'NON_TEST_ACCOUNT_REFUSED' };
  const [policy, availability] = await Promise.all([loadFarmPolicy(options.nativeRoot ?? undefined), api.farmAvailability()]);
  const catalog = availability.ok ? availability.body?.maps ?? [] : [];
  const towns = availability.ok ? availability.body?.towns ?? [] : [];
  return {
    api, charId, authority, character, policy, ledger,
    execute: options.execute,
    options,
    logDir: join(options.runtimeRoot, 'logs'),
    pollMs: options.pollMs,
    openKore: probeOpenKoreProcesses(),
    mapCatalog: catalog,
    farmMaps: new Set(catalog.filter((row) => row.buttonState !== 'UNAVAILABLE_MAP').map((row) => row.map)),
    transitMaps: new Set([...towns.map((row) => row.map), 'g8l_hub', character?.saveMap].filter(Boolean)),
    commandBudget: options.commandBudget ?? 80,
    timeouts: { ...DEFAULT_TIMEOUTS, ...(options.observeMs ? { observeMs: options.observeMs } : {}) },
  };
}

async function runStateful(ctx, options) {
  const result = new ScenarioResult('I_stateful', { charId: ctx.charId, seed: options.seed, steps: options.steps });
  const supported = new Set(LIVE_SUPPORTED);
  const replay = options.replay ? JSON.parse(readFileSync(options.replay, 'utf8')) : null;
  const sequence = replay?.REPLAY?.scenarios?.find((entry) => entry.id === 'I_stateful')?.actions ??
    generateSequence({ seed: options.seed, steps: options.steps, supported });
  result.evidence.actions = sequence;
  if (!ctx.execute) return result.finish(STATUS.DRY_RUN);
  const executor = createLiveExecutor(ctx, result);
  const outcome = await runSequence(sequence, executor);
  result.evidence.steps = outcome.steps;
  if (outcome.failed) {
    result.evidence.signature = outcome.signature;
    result.fail({ layer: 'INVARIANT', lastConfirmedGood: outcome.steps.filter((step) => step.ok).at(-1)?.action ?? null,
      expected: 'step ' + outcome.failingIndex + ' ' + outcome.failingAction + ' keeps invariants and mode ' +
        outcome.steps.at(-1).expectedMode, actual: outcome.signature });
    if (options.shrink) {
      const shrunk = await shrinkSequence(sequence.slice(0, outcome.failingIndex + 1), async (candidate) => {
        const rerun = await runSequence(candidate, executor);
        return rerun.failed ? rerun.signature : null;
      }, { maxRuns: 12 });
      result.evidence.shrink = { ORIGINAL_FAILING_SEQUENCE_LENGTH: sequence.length,
        MINIMIZED_SEQUENCE_LENGTH: shrunk.minimizedLength ?? null, MINIMAL_REPRO_SEQUENCE: shrunk.minimized,
        reproduced: shrunk.reproduced, runs: shrunk.runs };
    }
  }
  await executor.reset('PERSISTENT_IDLE');
  return result.finish();
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) { console.log(helpText()); return 0; }
  const ledger = new CommandLedger();
  const run = { profile: options.scenario ?? options.profile, startedAt: Date.now(), execute: options.execute,
    sourceSha: sourceIdentity(), scenarios: [], seed: options.seed, replayOptions: { deathMap: options.deathMap,
      crossMapTarget: options.crossMapTarget, sweepProfile: options.sweepProfile, steps: options.steps } };
  if (run.profile === 'supply-matrix') {
    // Fail before registration/login or gameplay writes at this source tuple.
    // Generic supplyFixture and reserved TEST_PLAYER cannot satisfy this gate.
    const result = await SCENARIOS['supply-matrix']({ execute: false, options });
    result.evidence.plan = supplyMatrixPlan();
    if (options.execute) result.block(MATRIX_FIXTURE_GAP);
    run.scenarios.push(result);
    return writeRun(run, options, ledger);
  }
  if (options.profile === 'replay-log') {
    const policy = await loadFarmPolicy(options.nativeRoot ?? undefined);
    run.policy = policy.available ? { engagement: policy.engagement, supply: policy.supply, sources: policy.sources } : policy;
    run.testCharacter = { charId: options.char, mode: 'HISTORICAL_REPLAY', log: options.log };
    // --supply-policy: the supplyPolicy JSON of the start_farm payload that governed the log window.
    const supplyPolicy = options.supplyPolicy ? JSON.parse(readFileSync(options.supplyPolicy, 'utf8')) : null;
    run.scenarios.push(replayNativeLog({ path: options.log, charId: options.char, policy, supplyPolicy }));
    return writeRun(run, options, ledger);
  }
  if (options.provision) {
    run.fixture = await ensureDedicatedCharacter({ origin: options.origin, allowCreate: true });
    if (run.fixture.status !== 'READY') {
      run.scenarios.push(new ScenarioResult('P_provision').block(run.fixture.status, run.fixture).finish(STATUS.BLOCKED));
      return writeRun(run, options, ledger);
    }
  }
  const ctx = await buildContext(options, ledger);
  if (ctx.blocked) {
    run.scenarios.push(new ScenarioResult('P_context').block(ctx.blocked).finish(STATUS.BLOCKED));
    return writeRun(run, options, ledger);
  }
  run.testCharacter = { charId: ctx.charId, accountId: ctx.character?.accountId ?? ctx.api.account?.accountId ?? null,
    name: ctx.character?.name ?? ctx.api.account?.characterName ?? null, isTest: ctx.character?.isTest ?? null,
    baseLevel: ctx.character?.baseLevel ?? null };
  run.policy = ctx.policy?.available ? { engagement: ctx.policy.engagement, supply: ctx.policy.supply, sources: ctx.policy.sources }
    : ctx.policy;
  const release = options.execute ? acquireLock(resolve(ROOT, options.out), ctx.charId) : () => {};
  try {
    const list = options.profile === 'stateful' && !options.scenario ? ['preflight', 'stateful'] : scenarioList(options);
    for (const name of list) {
      let result;
      try {
        result = name === 'stateful' ? await runStateful(ctx, options) : await SCENARIOS[name](ctx);
      } catch (error) {
        result = new ScenarioResult(name).fail({ layer: 'TIMEOUT', expected: name + ' completes',
          actual: 'EXCEPTION ' + (error?.message ?? String(error)).slice(0, 300) }).finish();
      }
      run.scenarios.push(result);
      if (name === 'preflight' && result.status !== STATUS.PASS && options.execute) break;
    }
  } finally {
    release();
  }
  return writeRun(run, options, ledger);
}

function writeRun(run, options, ledger) {
  run.endedAt = Date.now();
  run.ledger = ledger.entries;
  const traces = run.scenarios.map((entry) => entry.model).filter(Boolean);
  run.coverage = coverage(traces);
  run.invariantSummary = invariantSummary(run.scenarios.flatMap((entry) => entry.invariants ?? []));
  run.metrics = Object.fromEntries(run.scenarios.filter((entry) => Object.keys(entry.metrics ?? {}).length)
    .map((entry) => [entry.id, entry.metrics]));
  const artifact = buildArtifact(run);
  const dir = resolve(ROOT, options.out, new Date(run.startedAt).toISOString().replace(/[:.]/g, '-') + '-' + run.profile);
  mkdirSync(dir, { recursive: true });
  const markdown = markdownSummary(artifact);
  writeFileSync(join(dir, 'result.json'), JSON.stringify(artifact, null, 2));
  writeFileSync(join(dir, 'summary.md'), markdown);
  if (options.json) console.log(JSON.stringify(artifact, null, 2));
  else console.log(markdown + '\nArtifact: ' + join(dir, 'result.json'));
  const statuses = run.scenarios.map((entry) => entry.status);
  if (statuses.includes(STATUS.FAIL)) return 1;
  if (statuses.every((status) => [STATUS.PASS, STATUS.DRY_RUN].includes(status))) return 0;
  return 2;
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : null;
if (invoked && invoked === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }).catch((error) => {
    console.error(JSON.stringify({ tool: TOOL_VERSION, result: 'BLOCKED', error: error?.message ?? String(error) }));
    process.exitCode = 2;
  });
}
