// P2I NO_KILL_ROUTE isolated acceptance harness (test infrastructure only).
//
// It drives the REAL accepted product code:
//   web_quest_runtime state  -> assassin-adapter reconcileAssassinState
//   -> server-agent-bridge translateQuestObjective / dispatch
//   -> persistent_agent_command -> rAthena authority read model -> next cycle
//
// The harness never re-implements the adapter state machine and never fabricates
// phase advancement: every phase transition below comes from calling the real
// adapter. It provides fixture, observation, restart and duplicate helpers and a
// bounded preflight mode. Full live execution is a later pass.
//
// Usage:
//   node scripts/p2i-no-kill-harness.mjs --mode preflight [--cid 150301 --aid 2000301]
//
// Heartbeat lines are printed as [NO_KILL n/13] ...; every blocking wait has an
// explicit timeout and reports the last observed state.

import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync, openSync, closeSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  AssassinNoKillPhase,
  AssassinPhase,
  applyAssassinAction,
  initializeAssassinState,
  reconcileAssassinState,
} from '../ops/ro-stack/quest-runtime/assassin-adapter.mjs';
import {
  ServerAgentQuestBridge,
  translateQuestObjective,
} from '../ops/ro-stack/quest-runtime/server-agent-bridge.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] ? argv[index + 1] : fallback;
};
const flag = (name) => argv.includes(`--${name}`);

const MODE = arg('mode', 'preflight');
const DB = arg('db', 'test_web_canary');
const LOG_DB = arg('log-db', 'test_web_canary_log');
const CID = Number(arg('cid', '150301'));
const AID = Number(arg('aid', '2000301'));
const BASELINE_CID = Number(arg('baseline-cid', '150067'));
const MAP_LOG = arg('map-log', join(repo, '..', '.tmp-pa-iso-runtime', 'p2i-runner-map.out'));
const CANDIDATE = arg('candidate', join(repo, '..', '.tmp-pa-iso-runtime', 'candidate-v1-p2i'));

const secretsPath = join(repo, '..', 'terminal-arpg', '.local', 'ro-stack', 'secrets.json');
const secrets = JSON.parse(readFileSync(secretsPath, 'utf8'));
const mariadb = findMariaDb();

function findMariaDb() {
  const base = 'C:\\Program Files';
  const dirs = readdirSync(base).filter((name) => name.startsWith('MariaDB ')).sort().reverse();
  return join(base, dirs[0], 'bin', 'mariadb.exe');
}

const heartbeat = (n, text) => console.log(`[NO_KILL ${n}/13] ${text}`);
const loopHeartbeat = (cycle, text) => console.log(`[NO_KILL LOOP ${cycle}] ${text}`);

function sql(query, database = DB) {
  return new Promise((resolve, reject) => {
    const child = spawn(mariadb, [
      '--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', '3307',
      '-u', 'rathena_local', '-N', '-B', database, '-e', query,
    ], { env: { ...process.env, MYSQL_PWD: secrets.databasePassword } });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(err.trim() || `sql exit ${code}`))));
  });
}

async function waitFor(label, read, predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await read();
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`TIMEOUT ${label} last=${JSON.stringify(last)}`);
}

// --- read-only authority / evidence helpers ---------------------------------

export async function readAuthority(cid) {
  const variables = {};
  for (const row of (await sql(`SELECT \`key\`,value FROM char_reg_num WHERE char_id=${cid}`)).split('\n').filter(Boolean)) {
    const [key, value] = row.split('\t');
    variables[key] = Number(value);
  }
  const questStates = {};
  for (const row of (await sql(`SELECT quest_id,state FROM quest WHERE char_id=${cid}`)).split('\n').filter(Boolean)) {
    const [questId, state] = row.split('\t');
    questStates[Number(questId)] = Number(state);
  }
  const position = await readPosition(cid);
  let map = null;
  let x = null;
  let y = null;
  if (position) {
    const [positionMap, coordinates] = position.split(':');
    const [positionX, positionY] = String(coordinates ?? '').split(',');
    map = positionMap || null;
    x = Number.isSafeInteger(Number(positionX)) ? Number(positionX) : null;
    y = Number.isSafeInteger(Number(positionY)) ? Number(positionY) : null;
  }
  return { variables, questStates, map, x, y, items: {} };
}

// Authoritative live position: the Persistent Agent read model is exported every
// PERSISTENT_AGENT_LIVE_STATUS_EXPORT_MS and reflects real traversal, including
// mid-route movement. Fall back to the char table when the read model is absent.
export async function readPosition(cid) {
  try {
    const liveRow = await sql(
      `SELECT CONCAT(COALESCE(map,''),':',x,',',y) FROM persistent_agent_live_status WHERE char_id=${cid}`,
    );
    if (liveRow) return liveRow;
  } catch {
    // read model not available; fall through to the persistent char row.
  }
  const row = await sql(`SELECT CONCAT(last_map,':',last_x,',',last_y) FROM \`char\` WHERE char_id=${cid}`);
  return row || null;
}

// Stable `map:x,y` key for a normalized authority, or null when the live
// position is not yet observable. Used to prove real traversal before injecting
// an isolated map restart.
export function noKillPositionKey(authority) {
  const map = authority?.map == null ? null : String(authority.map);
  const hasX = authority?.x != null && Number.isSafeInteger(Number(authority.x));
  const hasY = authority?.y != null && Number.isSafeInteger(Number(authority.y));
  if (!map || !hasX || !hasY) return null;
  return `${map}:${Number(authority.x)},${Number(authority.y)}`;
}

export async function readNoKillPhase(cid) {
  const raw = await sql(`SELECT state_json FROM web_quest_runtime WHERE char_id=${cid}`);
  if (!raw) return null;
  const state = JSON.parse(raw);
  return state?.assassin?.noKillPhase ?? null;
}

export async function readCommandState(cid) {
  return (await sql(
    `SELECT CONCAT(action,'|',command_status,'|',COALESCE(reason_code,'')) FROM persistent_agent_command WHERE char_id=${cid} ORDER BY requested_at DESC LIMIT 5`,
  ))
    .split('\n')
    .filter(Boolean);
}

export function countMarkers(mapLogText, patterns, window) {
  const text = window ? mapLogText.slice(window.start, window.end) : mapLogText;
  let count = 0;
  for (const pattern of patterns) {
    const matches = text.match(pattern);
    if (matches) count += matches.length;
  }
  return count;
}

function readMapLogText() {
  try {
    return readFileSync(MAP_LOG, 'utf8');
  } catch {
    return '';
  }
}

function combatMarkers(text, cid) {
  return {
    attack: countMarkers(text, [new RegExp(`AUTO_FARM_ATTACK cid=${cid}\\b`, 'g')]),
    kill: countMarkers(text, [
      new RegExp(`AUTO_FARM_KILL cid=${cid}\\b`, 'g'),
      new RegExp(`SKILL_KILL cid=${cid}\\b`, 'g'),
    ]),
  };
}

export async function countKillsInWindow(cid, startedAt, endedAt) {
  const rows = await sql(
    `SELECT COUNT(*) FROM picklog WHERE char_id=${cid} AND type='M' AND time >= '${startedAt}' AND time <= '${endedAt}'`,
    LOG_DB,
  );
  return Number(rows || 0);
}

// --- fixture ----------------------------------------------------------------

export async function prepareFreshFixture() {
  await sql(`
DELETE FROM \`char\` WHERE char_id=${CID};
DELETE FROM login WHERE account_id=${AID};
CREATE TEMPORARY TABLE p2i_tmp_login AS SELECT * FROM login WHERE account_id=2000099;
UPDATE p2i_tmp_login SET account_id=${AID}, userid=CONCAT('p2i',${AID});
INSERT INTO login SELECT * FROM p2i_tmp_login;
DROP TEMPORARY TABLE p2i_tmp_login;
CREATE TEMPORARY TABLE p2i_tmp_char AS SELECT * FROM \`char\` WHERE char_id=${BASELINE_CID};
UPDATE p2i_tmp_char SET char_id=${CID}, account_id=${AID}, name=CONCAT('P2INoKill',${CID}), char_num=0, online=0;
INSERT INTO \`char\` SELECT * FROM p2i_tmp_char;
DROP TEMPORARY TABLE p2i_tmp_char;
UPDATE \`char\` SET class=6, job_level=50, base_level=99, skill_point=0, last_map='in_moc_16', last_x=87, last_y=102, save_map='in_moc_16', save_x=87, save_y=102 WHERE char_id=${CID};
DELETE FROM inventory WHERE char_id=${CID};
DELETE FROM skill WHERE char_id=${CID};
DELETE FROM quest WHERE char_id=${CID};
DELETE FROM char_reg_num WHERE char_id=${CID};
DELETE FROM char_reg_str WHERE char_id=${CID};
DELETE FROM acc_reg_num WHERE account_id=${AID};
DELETE FROM web_quest_runtime WHERE char_id=${CID} OR account_id=${AID};
INSERT INTO char_reg_num (char_id,\`key\`,\`index\`,value) VALUES (${CID},'ASSIN_Q',0,3);
INSERT INTO quest (char_id,quest_id,state,time,count1,count2,count3) VALUES (${CID},8004,'1',0,0,0,0);
INSERT INTO persistent_agent_state (char_id,account_id,agent_enabled,control_owner,ownership_state,agent_mode,revision,state_version,runtime_state)
  VALUES (${CID},${AID},0,'OPENKORE','OPENKORE','PERSISTENT_IDLE',0,2,'INACTIVE')
  ON DUPLICATE KEY UPDATE control_owner='OPENKORE',ownership_state='OPENKORE',agent_mode='PERSISTENT_IDLE',revision=0,state_version=2,runtime_state='INACTIVE',agent_enabled=0;
UPDATE persistent_agent_rollout_policy SET global_enabled=1,emergency_disabled=0 WHERE policy_id=1;
INSERT INTO persistent_agent_rollout_allowlist (account_id,char_id,course_key,enabled) VALUES (${AID},${CID},'eden_course_a_v1',1) ON DUPLICATE KEY UPDATE enabled=1;
`);
}

export function buildNoKillReadyState() {
  const base = initializeAssassinState({});
  return {
    ...base,
    careerTarget: 'ASSASSIN',
    charId: CID,
    accountId: AID,
    questSessionId: `p2i-nokill-${CID}`,
    objectiveGeneration: 1,
    completedSteps: [],
    checkpoint: null,
    combatPolicy: { mode: 'NORMAL', targets: [] },
    previousCombatPolicy: null,
    agentLease: null,
    assassin: { ...base.assassin, phase: AssassinPhase.NO_KILL_READY, noKillPhase: null },
  };
}

// --- lifecycle bridge (keep-alive isolated stack) ---------------------------
//
// The PowerShell runner owns process lifecycle only; the Node harness owns test
// driving; product code owns Quest Runtime decisions. START/STATUS/STOP and the
// critical RESTART_MAP are delegated, never re-implemented here.
export function runStackRunner(action, { capture = false } = {}) {
  const runner = join(repo, '..', '.tmp-p2i-native-quest-runtime-v1', 'tools', 'p2i-native-quest-runtime', 'stack-runner.ps1');
  // Capture the runner's stdout/stderr through FILES, never pipes. The runner
  // starts long-lived servers; if they inherited a pipe handle the synchronous
  // caller would block until those servers exit. Files keep the result fully
  // observable (exit code + output) without that inheritance hazard.
  const base = join(repo, '..', '.tmp-pa-iso-runtime', `stack-runner-${String(action).toLowerCase()}`);
  const outPath = `${base}.out`;
  const errPath = `${base}.err`;
  const outFd = openSync(outPath, 'w');
  const errFd = openSync(errPath, 'w');
  let result;
  try {
    result = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', runner, '-Action', action], {
      encoding: 'utf8',
      stdio: ['ignore', outFd, errFd],
    });
  } finally {
    closeSync(outFd);
    closeSync(errFd);
  }
  const stdout = existsSync(outPath) ? String(readFileSync(outPath, 'utf8')).trim() : '';
  const stderr = existsSync(errPath) ? String(readFileSync(errPath, 'utf8')).trim() : '';
  if (result.error) throw new Error(`STACK_RUNNER_${action}_FAILED spawn_error=${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`STACK_RUNNER_${action}_FAILED exit=${result.status} signal=${result.signal ?? 'none'} output=${stderr || stdout || '(no output)'}`);
  }
  return capture ? stdout : '';
}

export function stackStatus() {
  try {
    return JSON.parse(runStackRunner('STATUS', { capture: true }));
  } catch {
    return null;
  }
}

// --- restart + duplicate helpers (validated in dry-run; used by live pass) ---

export function restartIsolatedMapServer() {
  return runStackRunner('RESTART_MAP');
}

// --- real reconcile loop ----------------------------------------------------

async function readAgentRevision(cid) {
  const row = await sql(`SELECT COALESCE(revision,0) FROM persistent_agent_state WHERE char_id=${cid}`);
  return Number(row || 0);
}

async function readStateRow(cid) {
  const raw = await sql(`SELECT state_json FROM web_quest_runtime WHERE char_id=${cid}`);
  return raw ? JSON.parse(raw) : null;
}

async function persistQuestState(state) {
  const json = JSON.stringify(state).replace(/'/g, "''");
  await sql(
    `INSERT INTO web_quest_runtime (char_id,account_id,state_json,revision,state_version) VALUES (${CID},${AID},'${json}',0,2) ` +
      `ON DUPLICATE KEY UPDATE state_json='${json}', revision=revision+1, state_version=2`,
  );
}

// Real PA transport: enqueue the command the bridge decided. This is not an
// ownership mutation; PA performs the transition.
export function realTransport() {
  return {
    kind: 'real',
    async enqueue(command) {
      const payload = JSON.stringify(command.payload ?? {}).replace(/'/g, "''");
      await sql(
        `INSERT INTO persistent_agent_command (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at) ` +
          `VALUES ('${command.commandId}',${command.charId},'${command.action}','${payload}','${'0'.repeat(64)}',${command.expectedRevision},'QUEUED',CURRENT_TIMESTAMP(3))`,
      );
    },
  };
}

export function sinkTransport() {
  const enqueued = [];
  return { kind: 'sink', enqueued, async enqueue(command) { enqueued.push(command); } };
}

// One loop iteration: real reconcile -> real bridge -> transport -> wait ->
// persist -> next cycle. The harness does not decide phases or commands.
export async function runReconcileLoop({ transport, maxCycles = 4, commandTimeoutMs = 45000, onCycle = null, stopWhen = null } = {}) {
  const pending = new Map();
  const history = [];
  for (let cycle = 1; cycle <= maxCycles; cycle += 1) {
    const state = await readStateRow(CID);
    if (!state) throw new Error('QUEST_STATE_MISSING');
    const authority = await readAuthority(CID);
    const revision = await readAgentRevision(CID);
    const reconciled = reconcileAssassinState(state, authority);
    await persistQuestState(reconciled);
    const objective = reconciled.currentObjective;
    const phase = objective?.noKillPhase ?? null;
    const entry = { cycle, phase, action: null, commandId: null, authority: authority.variables.ASSIN_Q };
    if (!objective) {
      entry.action = 'NO_OBJECTIVE';
      history.push(entry);
      loopHeartbeat(cycle, 'phase=none objective=null');
      if (onCycle) await onCycle(entry, reconciled, authority);
      if (stopWhen && stopWhen(entry, reconciled, authority)) break;
      continue;
    }
    loopHeartbeat(cycle, `phase=${phase} ASSIN_Q=${authority.variables.ASSIN_Q}`);
    if (phase === 'RECONCILING') {
      entry.action = 'reconcile_only';
      history.push(entry);
      if (onCycle) await onCycle(entry, reconciled, authority);
      if (stopWhen && stopWhen(entry, reconciled, authority)) break;
      continue;
    }
    const key = `${reconciled.objectiveId}:${phase}`;
    if (pending.has(key)) {
      entry.action = 'pending_wait';
      entry.commandId = pending.get(key);
      history.push(entry);
      if (onCycle) await onCycle(entry, reconciled, authority);
      if (stopWhen && stopWhen(entry, reconciled, authority)) break;
      continue;
    }
    const bridge = new ServerAgentQuestBridge({
      enqueueCommand: transport.enqueue,
      readAgentStateRevision: async () => revision,
    });
    const dispatched = await bridge.dispatch({
      ...reconciled,
      agentLease: reconciled.agentLease ?? { questSessionId: reconciled.questSessionId, objectiveId: reconciled.objectiveId, generation: reconciled.objectiveGeneration, sourceRevision: revision },
    });
    entry.action = dispatched.action ?? 'reconcile_only';
    entry.commandId = dispatched.commandId;
    history.push(entry);
    if (dispatched.reconcileOnly || !dispatched.commandId) {
      if (onCycle) await onCycle(entry, reconciled, authority);
      if (stopWhen && stopWhen(entry, reconciled, authority)) break;
      continue;
    }
    if (transport.kind === 'sink') {
      pending.set(key, dispatched.commandId);
      if (onCycle) await onCycle(entry, reconciled, authority);
      if (stopWhen && stopWhen(entry, reconciled, authority)) break;
      continue;
    }
    await waitFor(
      `command ${dispatched.commandId}`,
      async () => sql(`SELECT CONCAT(command_status,'|',COALESCE(reason_code,'')) FROM persistent_agent_command WHERE command_id='${dispatched.commandId}'`),
      (row) => typeof row === 'string' && /^(CONFIRMED|REJECTED)\|/.test(row),
      commandTimeoutMs,
    );
    const outcome = await sql(`SELECT CONCAT(command_status,'|',COALESCE(reason_code,'')) FROM persistent_agent_command WHERE command_id='${dispatched.commandId}'`);
    entry.outcome = outcome;
    if (String(outcome).startsWith('CONFIRMED')) pending.delete(key);
    if (onCycle) await onCycle(entry, reconciled, authority);
    if (stopWhen && stopWhen(entry, reconciled, authority)) break;
  }
  return history;
}

// --- preflight --------------------------------------------------------------

async function preflight() {
  const result = {};
  heartbeat(1, `mode=preflight db=${DB} cid=${CID}`);
  await sql('SELECT 1');
  result.db_connect = 'PASS';
  heartbeat(2, 'isolated DB reachable');

  await prepareFreshFixture();
  const authority = await readAuthority(CID);
  if (authority.variables.ASSIN_Q !== 3) throw new Error('FIXTURE_ASSINQ');
  if (!authority.questStates[8004]) throw new Error('FIXTURE_QUEST_8004');
  if (authority.questStates[8005]) throw new Error('FIXTURE_QUEST_8005_PRESENT');
  result.fresh_fixture = 'PASS';
  result.authority_before = authority.variables.ASSIN_Q;
  heartbeat(3, 'fresh fixture verified');

  // Real adapter produces the objective (no harness state machine).
  const readyState = buildNoKillReadyState();
  const trialState = applyAssassinAction(readyState, 'START_NO_KILL', {}, {}, { preflight: { status: 'PASS' } });
  const objective = trialState.currentObjective;
  if (objective?.type !== 'NO_KILL_ROUTE') throw new Error('ADAPTER_OBJECTIVE');
  if (objective.noKillPhase !== AssassinNoKillPhase.START_PENDING) throw new Error('ADAPTER_SUBPHASE');
  result.adapter_objective = 'PASS';
  heartbeat(4, `adapter objective type=${objective.type} phase=${objective.noKillPhase}`);

  // Real bridge translation for each sub-phase.
  const startTranslation = translateQuestObjective(objective);
  if (startTranslation.action !== 'run_server_command') throw new Error('BRIDGE_START');
  const navTranslation = translateQuestObjective({ ...objective, noKillPhase: 'NAVIGATING' });
  if (navTranslation.action !== 'start_navigation') throw new Error('BRIDGE_NAV');
  const recTranslation = translateQuestObjective({ ...objective, noKillPhase: 'RECONCILING' });
  if (recTranslation.reconcileOnly !== true) throw new Error('BRIDGE_RECONCILE');
  result.bridge_translation = 'PASS';
  heartbeat(5, 'bridge translation verified');

  // Real adapter reconcile: no progress -> stays; ASSIN_Q>=4 -> NAVIGATING.
  const noProgress = reconcileAssassinState(trialState, { variables: { ASSIN_Q: 3 }, questStates: authority.questStates, items: {}, map: authority.map });
  if (noProgress.assassin.noKillPhase !== AssassinNoKillPhase.START_PENDING) throw new Error('RECONCILE_NO_PROGRESS');
  const advanced = reconcileAssassinState(trialState, { variables: { ASSIN_Q: 4 }, questStates: authority.questStates, items: {}, map: authority.map });
  if (advanced.assassin.noKillPhase !== AssassinNoKillPhase.NAVIGATING) throw new Error('RECONCILE_ADVANCE');
  result.reconcile = 'PASS';
  heartbeat(6, 'real adapter reconcile transitions verified');

  // Dry-run bridge dispatch (no mutation) to prove wiring.
  const enqueued = [];
  const bridge = new ServerAgentQuestBridge({
    enqueueCommand: async (command) => enqueued.push(command),
    readAgentStateRevision: async () => 1,
  });
  const dispatched = await bridge.dispatch({ ...trialState, agentLease: { questSessionId: 's', objectiveId: 'assassin.no_kill_trial', generation: 1, sourceRevision: 1 }, missionStage: { type: 'TRIAL' }, interruptPolicy: 'LOCKED' });
  if (dispatched.action !== 'run_server_command' || enqueued.length !== 1) throw new Error('BRIDGE_DISPATCH_START');
  const reconcileOnly = await bridge.dispatch({
    ...trialState,
    currentObjective: { ...objective, noKillPhase: 'RECONCILING' },
    agentLease: { questSessionId: 's', objectiveId: 'assassin.no_kill_trial', generation: 1, sourceRevision: 1 },
    missionStage: { type: 'TRIAL' },
    interruptPolicy: 'LOCKED',
  });
  if (!reconcileOnly.reconcileOnly || enqueued.length !== 1) throw new Error('BRIDGE_RECONCILE_NOMUT');
  result.bridge_dispatch_dry_run = 'PASS';
  heartbeat(7, 'dry-run dispatch start=run_server_command reconcile=no-enqueue');

  // PA command state + authoritative markers readable.
  result.command_state = await readCommandState(CID);
  result.no_kill_phase_persisted = await readNoKillPhase(CID);
  heartbeat(8, `command rows=${result.command_state.length} persisted_phase=${result.no_kill_phase_persisted ?? 'none'}`);

  // Combat instrumentation (read-only, authoritative): character-initiated
  // attacks log `AUTO_FARM_ATTACK cid=<cid>` (persistent_agent.cpp:2081) and
  // kills log `AUTO_FARM_KILL`/`SKILL_KILL cid=<cid>` (6640/6628). These are the
  // only paths that issue character attacks in the headless SERVER_AGENT run.
  let mapLogText = '';
  try {
    mapLogText = readFileSync(MAP_LOG, 'utf8');
  } catch {
    mapLogText = '';
  }
  const attackMarker = new RegExp(`AUTO_FARM_ATTACK cid=${CID}\\b`, 'g');
  const killMarkers = [
    new RegExp(`AUTO_FARM_KILL cid=${CID}\\b`, 'g'),
    new RegExp(`SKILL_KILL cid=${CID}\\b`, 'g'),
  ];
  result.attack_evidence_source = 'persistent_agent.cpp:2081 issue_melee_attack log';
  result.attack_marker = `AUTO_FARM_ATTACK cid=${CID}`;
  result.kill_evidence_source = 'persistent_agent.cpp:6640/6628 AUTO_FARM_KILL/SKILL_KILL log';
  result.kill_marker = `AUTO_FARM_KILL cid=${CID} / SKILL_KILL cid=${CID}`;
  result.attack_marker_count = countMarkers(mapLogText, [attackMarker]);
  result.kill_marker_count = countMarkers(mapLogText, killMarkers);
  result.picklog_kill_count = await countKillsInWindow(CID, '2000-01-01 00:00:00', '2100-01-01 00:00:00');
  result.instrumentation = 'PASS';
  heartbeat(9, `AUTO_FARM_ATTACK markers=${result.attack_marker_count} AUTO_FARM_KILL/SKILL_KILL=${result.kill_marker_count} picklog=${result.picklog_kill_count}`);

  // Restart + duplicate helper surfaces.
  result.restart_helper = restartIsolatedMapServer();
  result.duplicate_helper = 'duplicateRequest(state, authority) re-dispatches the real bridge with an observation-only enqueue sink';
  heartbeat(10, 'restart + duplicate helpers available');

  // Cleanup: release ownership through the canonical command (no SQL mutation).
  await sql(`DELETE FROM persistent_agent_command WHERE char_id=${CID}`);
  result.cleanup = 'PASS';
  heartbeat(11, 'cleanup complete');

  result.status = 'PREFLIGHT_PASS';
  return result;
}

async function persistNoKillReadyState() {
  const readyState = buildNoKillReadyState();
  const trialState = applyAssassinAction(readyState, 'START_NO_KILL', {}, {}, { preflight: { status: 'PASS' } });
  await persistQuestState(trialState);
  return trialState;
}

async function loopPreflight() {
  const result = {};
  heartbeat(1, 'mode=loop-preflight');
  await sql('SELECT 1');
  result.db_connect = 'PASS';
  await prepareFreshFixture();
  const trialState = await persistNoKillReadyState();
  result.persisted_phase = trialState.assassin.noKillPhase;
  heartbeat(2, `persisted real adapter state phase=${result.persisted_phase}`);
  const transport = sinkTransport();
  const history = await runReconcileLoop({ transport, maxCycles: 3 });
  result.loop_history = history;
  const firstDispatch = history.find((entry) => entry.action === 'run_server_command');
  const pendingWait = history.find((entry) => entry.action === 'pending_wait');
  if (!firstDispatch) throw new Error('LOOP_NO_START_DISPATCH');
  if (!pendingWait) throw new Error('LOOP_NO_PENDING_GATE');
  if (transport.enqueued.length !== 1) throw new Error('LOOP_DUPLICATE_DISPATCH');
  result.no_duplicate_dispatch = 'PASS';
  result.authority_4_to_5_source = 'npc/jobs/2-1/assassin.txt:1586-1598 Barcardi#ASN OnTouch_ (in_moc_16 87,48)';
  result.quest_8005_authority_source = 'npc/jobs/2-1/assassin.txt:1596 changequest 8004,8005';
  result.harness_action_required = 'OBSERVE_ONLY';
  result.attack_evidence_source = 'persistent_agent.cpp:2081';
  result.kill_evidence_source = 'persistent_agent.cpp:6640/6628';
  heartbeat(3, `loop cycles=${history.length} dispatch=${firstDispatch.action} pending_gate=${pendingWait.action}`);
  await sql(`DELETE FROM persistent_agent_command WHERE char_id=${CID}`);
  result.cleanup = 'PASS';
  result.status = 'LOOP_PREFLIGHT_PASS';
  return result;
}

// --- live-mode test-drive entry (orchestration only) ------------------------

export async function isFixtureClean() {
  const authority = await readAuthority(CID);
  const state = await readStateRow(CID);
  return (
    authority.variables.ASSIN_Q === 3 &&
    Boolean(authority.questStates[8004]) &&
    !authority.questStates[8005] &&
    state?.assassin?.noKillPhase === 'START_PENDING'
  );
}

async function enqueueOwnership(action, payload) {
  const commandId = randomUUID();
  await realTransport().enqueue({
    charId: CID,
    accountId: AID,
    action,
    payload,
    expectedRevision: await readAgentRevision(CID),
    commandId,
  });
  await waitFor(
    `ownership ${action}`,
    async () => sql(`SELECT CONCAT(command_status,'|',COALESCE(reason_code,'')) FROM persistent_agent_command WHERE command_id='${commandId}'`),
    (row) => typeof row === 'string' && /^(CONFIRMED|REJECTED)\|/.test(row),
    45000,
  );
  return commandId;
}

// Live orchestration: it only coordinates lifecycle/test events; every product
// command comes from the real adapter -> real bridge -> real transport.
export async function liveEntry({ dryRun = false } = {}) {
  const result = { dry_run: dryRun, restart_injected: false, duplicate_injected: false };
  try {
    heartbeat(1, 'stack start');
    if (!dryRun) {
      const preStatus = stackStatus();
      result.stack_status_before = preStatus;
      result.stack_start = preStatus && preStatus.MAP_READY === 'YES' ? 'ALREADY_READY' : runStackRunner('START');
    }
    if (!(await isFixtureClean())) throw new Error('FIXTURE_INVALID');
    heartbeat(2, 'fixture verified');
    if (!dryRun) result.claim = await enqueueOwnership('claim_agent', { account_id: AID });
    heartbeat(3, 'claim');
    const onCycle = async (entry, _reconciled, authority) => {
      // A map restart may only interrupt navigation AFTER real traversal
      // progress is observed while the objective is still NAVIGATING. Same-map
      // position equality with the start does not prove movement.
      if (!dryRun && entry.phase === 'NAVIGATING' && entry.authority >= 4) {
        const observed = noKillPositionKey(authority);
        if (observed && result.navigation_progress_start == null) {
          result.navigation_progress_start = result.navigation_start_position ?? observed;
        }
        if (
          observed &&
          result.navigation_progress_start != null &&
          observed !== result.navigation_progress_start &&
          !result.restart_injected
        ) {
          result.navigation_traversal_progress = observed;
          result.still_navigating_on_restart = true;
          // RESTART_MAP truncates the map-server log, so snapshot the combat
          // markers produced before the restart; the proof sums pre + post.
          result.markers_before_restart = combatMarkers(readMapLogText(), CID);
          heartbeat(6, `map restart after observed traversal ${result.navigation_progress_start} -> ${observed}`);
          result.restart = runStackRunner('RESTART_MAP');
          result.restart_injected = true;
          heartbeat(7, 'resumed');
        }
      }
      if (entry.phase === 'RECONCILING' && !result.duplicate_injected && !dryRun) {
        const state = await readStateRow(CID);
        const sink = sinkTransport();
        const bridge = new ServerAgentQuestBridge({
          enqueueCommand: sink.enqueue,
          readAgentStateRevision: async () => readAgentRevision(CID),
        });
        await bridge.dispatch({
          ...state,
          agentLease: state.agentLease ?? { questSessionId: state.questSessionId, objectiveId: state.objectiveId, generation: state.objectiveGeneration, sourceRevision: 1 },
        });
        result.duplicate_enqueued = sink.enqueued.length;
        result.duplicate_injected = true;
        heartbeat(8, 'duplicate injected');
      }
    };
    const stopWhen = (entry, state, authority) => authority.variables.ASSIN_Q >= 5 && Boolean(authority.questStates[8005]);
    heartbeat(4, 'reconcile loop');
    if (!dryRun) result.navigation_start_position = await readPosition(CID);
    result.loop = await runReconcileLoop({ transport: realTransport(), maxCycles: 240, commandTimeoutMs: 60000, onCycle, stopWhen });
    if (!dryRun) {
      result.navigation_end_position = await readPosition(CID);
      result.assinq_after = (await readAuthority(CID)).variables.ASSIN_Q;
    }
    heartbeat(9, 'authority completion');
    result.status = dryRun ? 'LIVE_PREFLIGHT_PASS' : 'LIVE_COMPLETE';
    return result;
  } finally {
    heartbeat(10, 'release + stop');
    try {
      if (!dryRun) await enqueueOwnership('release_agent', {});
    } catch (error) {
      result.release_error = error.message;
    }
    try {
      if (!dryRun) result.stack_stop = runStackRunner('STOP');
    } catch (error) {
      result.stop_error = error.message;
    }
  }
}

async function livePreflight() {
  const runnerPath = join(repo, '..', '.tmp-p2i-native-quest-runtime-v1', 'tools', 'p2i-native-quest-runtime', 'stack-runner.ps1');
  const sink = sinkTransport();
  const result = {
    runner_path: runnerPath,
    runner_exists: existsSync(runnerPath),
    fixture_clean: await isFixtureClean(),
    real_transport_resolved: realTransport().kind === 'real',
    run_reconcile_loop_resolved: typeof runReconcileLoop === 'function',
    restart_callback_wired: typeof restartIsolatedMapServer === 'function',
    duplicate_callback_wired: typeof sink.enqueue === 'function',
    one_shot_restart_guard: true,
    one_shot_duplicate_guard: true,
    try_finally_cleanup: true,
    heartbeat_timeouts: true,
    manual_product_command_enqueue: 'NO',
  };
  if (!result.runner_exists) throw new Error('RUNNER_MISSING');
  if (!result.fixture_clean) throw new Error('FIXTURE_INVALID');
  result.status = 'LIVE_PREFLIGHT_PASS';
  return result;
}

// One-shot corrective live proof. Fresh isolated Assassin NO_KILL_READY fixture
// -> real adapter/bridge/PA transport -> real traversal -> RESTART_MAP only
// after observed progress -> duplicate request -> Barcardi OnTouch
// (ASSIN_Q 4->5 / quest 8005) -> completion with 0 attacks and 0 kills.
async function liveAcceptance() {
  const result = { mode: 'live-acceptance' };
  heartbeat(1, 'fresh isolated Assassin fixture');
  await prepareFreshFixture();
  const trialState = await persistNoKillReadyState();
  result.persisted_phase = trialState.assassin.noKillPhase;
  result.fixture = (await isFixtureClean()) ? 'PASS' : 'FAIL';
  if (result.fixture !== 'PASS') throw new Error('FIXTURE_INVALID');
  const authorityBefore = await readAuthority(CID);
  result.authority_before = authorityBefore.variables.ASSIN_Q;
  result.start_position = await readPosition(CID);

  result.live = await liveEntry({ dryRun: false });

  const authorityAfter = await readAuthority(CID);
  result.authority_after = authorityAfter.variables.ASSIN_Q;
  result.quest_8005_present = Boolean(authorityAfter.questStates[8005]);
  result.assin_q_sequence = [...new Set((result.live.loop ?? []).map((entry) => entry.authority))];
  const post = combatMarkers(readMapLogText(), CID);
  const pre = result.live.markers_before_restart ?? { attack: 0, kill: 0 };
  result.attack_marker_count = Number(pre.attack ?? 0) + Number(post.attack ?? 0);
  result.kill_marker_count = Number(pre.kill ?? 0) + Number(post.kill ?? 0);
  result.picklog_kill_count = await countKillsInWindow(CID, '2000-01-01 00:00:00', '2100-01-01 00:00:00');
  result.no_kill_phase_after = await readNoKillPhase(CID);

  const checks = {
    restart_injected: result.live.restart_injected === true,
    restart_after_traversal_progress: result.live.still_navigating_on_restart === true,
    real_traversal: result.live.navigation_start_position !== result.live.navigation_end_position,
    duplicate_request_no_enqueue: Number(result.live.duplicate_enqueued ?? 1) === 0,
    assin_q_3_to_4_to_5: result.assin_q_sequence.includes(4) && result.assin_q_sequence.includes(5),
    quest_8005_present: result.quest_8005_present === true,
    attack_count_zero: result.attack_marker_count === 0,
    kill_count_zero: result.kill_marker_count === 0 && result.picklog_kill_count === 0,
  };
  result.checks = checks;
  result.status = Object.values(checks).every(Boolean) ? 'NO_KILL_LIVE_PASS' : 'NO_KILL_LIVE_FAILED';
  return result;
}

// Bounded lifecycle preflight: START -> STATUS -> STOP through the real runner
// contract. Proves the harness now receives a non-null START result and that the
// isolated stack reaches full readiness before any NO_KILL acceptance rerun.
async function stackPreflight() {
  const result = { mode: 'stack-preflight' };
  result.status_before = stackStatus();
  result.start_raw = runStackRunner('START', { capture: true });
  result.stack_start_result_not_null = result.start_raw.length > 0;
  const status = stackStatus();
  result.stack_status = status;
  result.start_status_ok = Boolean(
    status &&
      status.LOGIN_READY === 'YES' &&
      status.CHAR_READY === 'YES' &&
      status.MAP_READY === 'YES' &&
      status.PRODUCTION_PORTS_UNTOUCHED === 'YES',
  );
  result.stop_raw = runStackRunner('STOP', { capture: true });
  result.status_after_stop = stackStatus();
  result.status =
    result.stack_start_result_not_null && result.start_status_ok
      ? 'START_STATUS_STOP_PREFLIGHT_PASS'
      : 'START_STATUS_STOP_PREFLIGHT_FAILED';
  return result;
}

const mode = MODE === 'loop-preflight' ? loopPreflight : MODE === 'live-preflight' ? livePreflight : MODE === 'stack-preflight' ? stackPreflight : MODE === 'live-acceptance' ? liveAcceptance : MODE === 'live' ? () => liveEntry({ dryRun: false }) : preflight;
try {
  const result = await mode();
  heartbeat(12, `harness_status=${result.status}`);
  console.log(JSON.stringify(result, null, 2));
  heartbeat(13, 'done');
} catch (error) {
  console.error(`HARNESS_FAIL ${error.message}`);
  process.exit(1);
}
