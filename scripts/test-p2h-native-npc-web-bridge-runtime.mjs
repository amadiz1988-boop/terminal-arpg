// P2H-NATIVE-NPC-WEB-BRIDGE runtime acceptance (ISOLATED STACK ONLY).
//
// Proves that a SERVER_AGENT (OpenKore controller count = 0) character can drive
// the native rAthena NPC dialog/service path over the canonical
// persistent_agent_command transport, and that the Web can authoritatively read
// the dialog state without OpenKore status.json:
//   - generic talk / next / select / close against a native script NPC
//   - native dialog read model (identity, phase, message, menu, buttons)
//   - status reset through the native Reset Girl script (5,000 Zeny, native
//     ResetStatus), including the native insufficient-Zeny rejection path
//
// No @resetstat, no direct pc_resetstate from the Web, no duplicated Reset Girl
// rules: rAthena always remains the only authority.
//
// Environment is supplied by the orchestrating PowerShell harness. Never touches
// production (origin, database and ids all come from the environment).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const origin = process.env.P2H_ORIGIN ?? 'http://127.0.0.1:8802';
const database = process.env.P2H_DB ?? 'test_web_canary';
const dbPort = process.env.P2H_DB_PORT ?? '3307';
const dbUser = process.env.P2H_DB_USER ?? 'rathena_local';
const dbPassword = process.env.P2H_DB_PASSWORD ?? '';
const password = process.env.P2H_PASSWORD ?? 'pr3bIsoTest1';
const mapLogPath = process.env.P2H_MAP_LOG ?? '';
const instanceRoot = process.env.P2H_INSTANCE_ROOT ?? '';

const primary = {
  username: process.env.P2H_USERNAME ?? 'edentest0912a',
  charId: Number(process.env.P2H_CHAR_ID ?? 150067),
  accountId: Number(process.env.P2H_AID ?? 2000099),
};

const DIALOG_NPC = process.env.P2H_DIALOG_NPC ?? 'P2H_Native_Dialog';
const DIALOG_NPC_MAP = process.env.P2H_DIALOG_NPC_MAP ?? 'prontera';
const RESET_NPC = process.env.P2H_RESET_NPC ?? 'Reset Girl';
const RESET_NPC_MAP = process.env.P2H_RESET_NPC_MAP ?? 'prontera';
const NATIVE_RESET_STAT_COST = 5000;

const RESET_STATS = ['str', 'agi', 'vit', 'int', 'dex', 'luk'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const checks = [];
function record(label, ok, detail = '') {
  checks.push({ label, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` :: ${detail}` : ''}`);
}
async function check(label, fn) {
  try {
    const detail = await fn();
    record(label, true, typeof detail === 'string' ? detail : '');
    return true;
  } catch (error) {
    record(label, false, error.message);
    return false;
  }
}

// --- isolated DB access ----------------------------------------------------
const mariaFolder = (await readdir('C:\\Program Files'))
  .filter((name) => name.startsWith('MariaDB '))
  .sort()
  .reverse()[0];
const maria = join('C:\\Program Files', mariaFolder, 'bin', 'mariadb.exe');
async function sql(statement, target = database) {
  const { stdout } = await execFileAsync(
    maria,
    [
      '--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', dbPort,
      '-u', dbUser, '-N', '-B', target, '--execute', statement,
    ],
    { env: { ...process.env, MYSQL_PWD: dbPassword }, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
  );
  return stdout.trim();
}

// --- dashboard session ------------------------------------------------------
function makeSession() {
  let cookie = '';
  return {
    cookie() {
      return cookie;
    },
    setCookie(pair) {
      if (pair) cookie = pair;
    },
    async call(path, options = {}) {
      const response = await fetch(`${origin}${path}`, {
        ...options,
        headers: {
          ...(cookie ? { cookie } : {}),
          ...(options.body ? { 'content-type': 'application/json' } : {}),
        },
      });
      for (const entry of response.headers.getSetCookie?.() ?? []) {
        const pair = entry.split(';')[0];
        if (pair.startsWith('ro_session=')) cookie = pair;
      }
      const text = await response.text();
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        body = text.slice(0, 300);
      }
      return { status: response.status, body };
    },
  };
}

async function login(session) {
  const response = await fetch(`${origin}/api/account`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: primary.username, password, sex: 'F' }),
  });
  assert.equal(response.status, 200, `login failed (${response.status})`);
  const pair = (response.headers.getSetCookie?.() ?? [])
    .map((entry) => entry.split(';')[0])
    .find((entry) => entry.startsWith('ro_session='));
  assert.ok(pair, 'session cookie missing');
  session.setCookie?.(pair);
}

async function waitFor(label, fn, timeoutMs = 60000, intervalMs = 400) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await sleep(intervalMs);
  }
  throw new Error(`${label} timed out`);
}

async function commandOutcome(commandId) {
  return await sql(
    `SELECT CONCAT(command_status,'|',COALESCE(reason_code,'')) FROM persistent_agent_command WHERE command_id='${String(commandId).replace(/'/g, "''")}'`,
  );
}
async function waitForCommand(commandId, timeoutMs = 45000) {
  return await waitFor(`command ${commandId}`, async () => {
    const row = await commandOutcome(commandId);
    return /^(CONFIRMED|REJECTED)\|/.test(row) ? row : null;
  }, timeoutMs);
}

const session = makeSession();
const summary = { checks: 0 };
let state = null;
let potionBeforeSelect = 0;
async function refreshState() {
  const { status, body } = await session.call('/api/state?view=full');
  assert.equal(status, 200, `state status ${status}`);
  state = body;
  return state;
}
function statValue(stat) {
  return Number(state?.character?.[stat]);
}
function zeny() {
  return Number(state?.character?.zeny);
}

// --- native dialog read model (GET /api/npc-dialog) -------------------------
async function nativeDialog() {
  const { status, body } = await session.call('/api/npc-dialog');
  if (status !== 200) return { active: false, status, body };
  return body;
}
async function waitForDialog(predicate, label, timeoutMs = 45000) {
  return await waitFor(label, async () => {
    const dialog = await nativeDialog();
    return predicate(dialog) ? dialog : null;
  }, timeoutMs, 300);
}
async function postDialog(action, extra = {}) {
  const { status, body } = await session.call('/api/npc-dialog', {
    method: 'POST',
    body: JSON.stringify({ action, ...extra, commandId: randomUUID() }),
  });
  assert.equal(status, 202, `dialog ${action} status ${status}`);
  assert.ok(body?.commandId, `dialog ${action} commandId missing`);
  return body;
}
async function completeDialog(commandId, label) {
  const outcome = await waitForCommand(commandId);
  assert.ok(outcome.startsWith('CONFIRMED|'), `${label} outcome ${outcome}`);
  return outcome;
}

// Run one full native Reset Girl dialog and choose the option whose native label
// matches `optionPattern`. Returns the observed zeny delta and the chosen index.
async function runResetGirlDialog(optionPattern, label) {
  const { status, body } = await session.call('/api/status-reset', {
    method: 'POST',
    body: JSON.stringify({ commandId: randomUUID() }),
  });
  assert.equal(status, 202, `${label} status-reset status ${status}`);
  assert.equal(body?.statusReset, 'NATIVE_RESET_GIRL_DIALOG_OPEN', `${label} statusReset ${body?.statusReset}`);
  const outcome = await waitForCommand(body.commandId);
  assert.ok(outcome.startsWith('CONFIRMED|'), `${label} service outcome ${outcome}`);
  const beforeZeny = zeny();
  const dialogOpen = await waitForDialog(
    (dialog) => dialog?.active && dialog.phase === 'NPC_WAIT_NEXT',
    `${label} reset dialog open`,
  );
  assert.equal(dialogOpen.npcName, RESET_NPC, `${label} npcName ${dialogOpen.npcName}`);
  assert.ok(
    String(dialogOpen.message ?? '').includes('Reset Girl'),
    `${label} native message missing: ${dialogOpen.message}`,
  );
  await completeDialog((await postDialog('next')).commandId, `${label} next`);
  const menu = await waitForDialog(
    (dialog) => dialog?.stage === 'select' && (dialog.responses ?? []).length > 0,
    `${label} reset menu`,
  );
  const index = (menu.responses ?? []).findIndex((response) => optionPattern.test(response));
  assert.ok(index >= 0, `${label} native menu missing option: ${JSON.stringify(menu.responses)}`);
  const dialogChoiceIndex = index + 1;
  await completeDialog((await postDialog('select', { index: dialogChoiceIndex })).commandId, `${label} select`);
  // The script applies its own Zeny deduction and reset, then closes.
  await waitForDialog((dialog) => !dialog?.active || dialog.stage === 'close', `${label} script end`, 30000);
  const current = await nativeDialog();
  if (current?.active) {
    await completeDialog((await postDialog('close')).commandId, `${label} close`);
    await waitForDialog((dialog) => !dialog?.active, `${label} closed`);
  }
  await refreshState();
  return { beforeZeny, afterZeny: zeny(), index: dialogChoiceIndex, responses: menu.responses };
}

try {
  await check('login', async () => {
    await login(session);
    return `cookie=${session.cookie().slice(0, 12)}…`;
  });

  await check('server_agent_read_model_source', async () => {
    await refreshState();
    assert.equal(state?.derived?.serverAgentReadModel, true, 'SERVER_AGENT read model not used');
    assert.equal(
      state?.derived?.liveSource,
      'rathena.persistent_agent.live_status',
      `liveSource ${state?.derived?.liveSource}`,
    );
    return `liveSource=${state.derived.liveSource}`;
  });

  await check('fixture_visible', async () => {
    await refreshState();
    assert.equal(String(state?.character?.map ?? ''), RESET_NPC_MAP, `map ${state?.character?.map}`);
    assert.ok(zeny() >= NATIVE_RESET_STAT_COST, `zeny ${zeny()}`);
    assert.ok(statValue('str') !== 1, `str already reset (${statValue('str')})`);
    return `map=${state.character.map} zeny=${zeny()} str=${statValue('str')}`;
  });

  // ------------------------ GENERIC NPC DIALOG ----------------------------
  await check('generic_dialog_talk_open_read_model', async () => {
    await completeDialog(
      (await postDialog('talk', { npcName: DIALOG_NPC, targetMap: DIALOG_NPC_MAP })).commandId,
      'talk',
    );
    const dialog = await waitForDialog(
      (value) => value?.active && value.phase === 'NPC_WAIT_NEXT',
      'generic dialog open',
    );
    assert.equal(dialog.source, 'persistent_agent');
    assert.equal(dialog.npcName, DIALOG_NPC);
    assert.ok(String(dialog.message ?? '').includes('P2H dialog line one'), `message ${dialog.message}`);
    assert.equal(dialog.canNext, true, 'canNext false');
    assert.equal(dialog.canClose, true, 'canClose false');
    assert.equal(dialog.waitingForInput, false, 'waitingForInput true');
    return `npc=${dialog.npcName} phase=${dialog.phase} canNext=${dialog.canNext}`;
  });

  await check('generic_dialog_next_menu_read_model', async () => {
    await completeDialog((await postDialog('next')).commandId, 'next');
    const dialog = await waitForDialog(
      (value) => value?.stage === 'select' && (value.responses ?? []).length > 0,
      'generic dialog menu',
    );
    assert.equal(dialog.phase, 'NPC_WAIT_MENU');
    assert.deepEqual(dialog.responses, ['Alpha', 'Beta', 'Exit']);
    assert.equal(dialog.waitingForInput, true, 'waitingForInput false');
    assert.equal(dialog.menuCount, 3, `menuCount ${dialog.menuCount}`);
    return `responses=${dialog.responses.join('/')}`;
  });

  await check('generic_dialog_select_confirmed', async () => {
    potionBeforeSelect = Number(
      await sql(
        `SELECT COALESCE(SUM(amount),0) FROM inventory WHERE char_id=${primary.charId} AND nameid=501`,
      ),
    );
    const outcome = await completeDialog(
      (await postDialog('select', { index: 2 })).commandId,
      'select',
    );
    return `select ${outcome} potion=${potionBeforeSelect}`;
  });

  await check('generic_dialog_close_completes_native_script_result', async () => {
    const current = await nativeDialog();
    if (current?.active) {
      await completeDialog((await postDialog('close')).commandId, 'close');
    }
    await waitForDialog((dialog) => !dialog?.active, 'generic dialog closed');
    const left = await sql(
      `SELECT COALESCE(agent_mode,'') FROM persistent_agent_state WHERE char_id=${primary.charId}`,
    );
    assert.equal(left, 'PERSISTENT_IDLE', `agent_mode ${left}`);
    // The native Beta branch (index 2) granted a potion; the PA inventory save on
    // dialog close must persist that script result. This is the native-script
    // execution proof, not a read-model-only assertion.
    const potion = await waitFor('native Beta branch item grant persisted', async () => {
      const amount = Number(
        await sql(
          `SELECT COALESCE(SUM(amount),0) FROM inventory WHERE char_id=${primary.charId} AND nameid=501`,
        ),
      );
      return amount >= potionBeforeSelect + 1 ? amount : null;
    }, 30000);
    return `agent_mode=${left} potion ${potionBeforeSelect}->${potion}`;
  });

  // --------------------------- RESET GIRL ---------------------------------
  await check('reset_girl_sufficient_zeny_native_path', async () => {
    const result = await runResetGirlDialog(/^\s*Reset Stats\s*$/i, 'reset');
    assert.equal(
      result.afterZeny,
      result.beforeZeny - NATIVE_RESET_STAT_COST,
      `zeny delta ${result.beforeZeny}->${result.afterZeny}`,
    );
    await waitFor('stats reset to 1', async () => {
      await refreshState();
      return RESET_STATS.every((stat) => statValue(stat) === 1) ? true : null;
    }, 30000);
    return `index=${result.index} zeny ${result.beforeZeny}->${result.afterZeny} stats->1`;
  });

  await check('reset_girl_dialog_text_is_native_script', async () => {
    // Open the dialog once more and read the exact script text; the read model
    // must carry the script-authored Zeny cost, not a Web-invented string.
    const { body } = await session.call('/api/status-reset', {
      method: 'POST',
      body: JSON.stringify({ commandId: randomUUID() }),
    });
    const outcome = await waitForCommand(body.commandId);
    assert.ok(outcome.startsWith('CONFIRMED|'), `outcome ${outcome}`);
    const dialog = await waitForDialog(
      (value) => value?.active && value.phase === 'NPC_WAIT_NEXT',
      'reset text dialog',
    );
    assert.ok(/Reset Stats:\s*5,000z/.test(String(dialog.message ?? '')), `message ${dialog.message}`);
    await completeDialog((await postDialog('close')).commandId, 'close');
    await waitForDialog((value) => !value?.active, 'reset text dialog closed');
    return 'message exposes native 5,000z Reset Stats cost';
  });

  await check('reset_girl_insufficient_zeny_rejected_natively', async () => {
    // Drain Zeny through the real native service until it is below the native
    // cost, then prove the script itself refuses without deducting anything.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await refreshState();
      if (zeny() < NATIVE_RESET_STAT_COST) break;
      await runResetGirlDialog(/^\s*Reset Stats\s*$/i, `drain-${attempt}`);
    }
    await refreshState();
    const lowZeny = zeny();
    assert.ok(lowZeny < NATIVE_RESET_STAT_COST, `zeny not drained: ${lowZeny}`);
    const beforeStats = RESET_STATS.map((stat) => statValue(stat));
    const result = await runResetGirlDialog(/^\s*Reset Stats\s*$/i, 'insufficient');
    await refreshState();
    assert.equal(result.afterZeny, lowZeny, `insufficient changed zeny ${lowZeny}->${result.afterZeny}`);
    const afterStats = RESET_STATS.map((stat) => statValue(stat));
    assert.deepEqual(afterStats, beforeStats, 'insufficient changed stats');
    return `zeny stayed ${lowZeny}, native script refused`;
  });

  await check('no_direct_reset_authority', async () => {
    const log = mapLogPath ? await (await import('node:fs/promises')).readFile(mapLogPath, 'utf8') : '';
    assert.ok(!/@resetstat|atcommand: resetstat/i.test(log), 'map log used @resetstat');
    const source = await (await import('node:fs/promises')).readFile(
      join(process.env.P2H_WEB_ROOT ?? process.cwd(), 'ops', 'ro-stack', 'dashboard.mjs'),
      'utf8',
    );
    assert.ok(!/pc_resetstate/i.test(source), 'Web references pc_resetstate');
    return 'no @resetstat, no Web pc_resetstate';
  });

  await check('openkore_processes_zero', async () => {
    const { stdout } = await execFileAsync('powershell', [
      '-NoProfile', '-Command',
      "@(Get-Process -Name 'openkore*','start.exe' -ErrorAction SilentlyContinue).Count",
    ]);
    const count = Number(stdout.trim());
    assert.equal(count, 0, `OpenKore processes=${count}`);
    return `openkore=${count}`;
  });

  await check('no_openkore_status_json_used', async () => {
    let statusFiles = 0;
    try {
      const entries = await readdir(instanceRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const inner = await readdir(join(instanceRoot, entry.name)).catch(() => []);
          if (inner.includes('status.json')) statusFiles += 1;
        }
      }
    } catch {}
    assert.equal(statusFiles, 0, `unexpected status.json files=${statusFiles}`);
    return `statusJsonFiles=${statusFiles}`;
  });

  summary.checks = checks.length;
  summary.failures = checks.filter((entry) => !entry.ok).length;
  console.log(`P2H_ACCEPTANCE ${checks.length - summary.failures}/${checks.length} PASS`);
} catch (error) {
  summary.checks = checks.length;
  summary.failures = checks.filter((entry) => !entry.ok).length + 1;
  console.log(`P2H_ACCEPTANCE_EXCEPTION ${error?.stack ?? error}`);
}

console.log(JSON.stringify({ summary, checks }, null, 2));
