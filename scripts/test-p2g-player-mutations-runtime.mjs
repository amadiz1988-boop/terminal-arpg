// P2G-CORE-PLAYER-MUTATIONS runtime acceptance (ISOLATED STACK ONLY).
//
// Proves that a SERVER_AGENT (OpenKore controller count = 0) character can
// execute explicit player mutations over the canonical persistent_agent_command
// transport and that rAthena remains the sole authority for:
//   - allocate_stat_point  (native pc_statusup)
//   - allocate_skill_point (native pc_calc_skilltree + pc_skillup)
//   - use_item             (native pc_useitem)
//   - card_insert          (native pc_insert_card)
// and that POST /api/status-reset fails explicitly with the product-policy code
// instead of silently falling back to OpenKore / @resetstat.
//
// Environment is supplied by the orchestrating PowerShell harness. Never touches
// production (origin, database and ids all come from the environment).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const origin = process.env.P2G_ORIGIN ?? 'http://127.0.0.1:8802';
const database = process.env.P2G_DB ?? 'test_web_canary';
const dbPort = process.env.P2G_DB_PORT ?? '3307';
const dbUser = process.env.P2G_DB_USER ?? 'rathena_local';
const dbPassword = process.env.P2G_DB_PASSWORD ?? '';
const password = process.env.P2G_PASSWORD ?? 'pr3bIsoTest1';
const mapLogPath = process.env.P2G_MAP_LOG ?? '';

const primary = {
  username: process.env.P2G_USERNAME ?? 'edentest0912a',
  charId: Number(process.env.P2G_CHAR_ID ?? 150067),
  accountId: Number(process.env.P2G_AID ?? 2000099),
};

const POTION_ITEM_ID = 501;
const KNIFE_ITEM_ID = 1201;
const FABRE_CARD_ID = 4002;
const PORING_CARD_ID = 4001;
const MISSING_ITEM_ID = 502;
const NOT_LEARNABLE_SKILL_ID = 19; // MG_FIREBOLT on a Novice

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
const mariaFolder = (await (await import('node:fs/promises')).readdir('C:\\Program Files'))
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

async function waitFor(label, fn, timeoutMs = 60000, intervalMs = 500) {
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
  const row = await sql(
    `SELECT CONCAT(command_status,'|',COALESCE(reason_code,'')) FROM persistent_agent_command WHERE command_id='${String(commandId).replace(/'/g, "''")}'`,
  );
  return row;
}
async function waitForCommand(commandId, timeoutMs = 45000) {
  return await waitFor(`command ${commandId}`, async () => {
    const row = await commandOutcome(commandId);
    return /^(CONFIRMED|REJECTED)\|/.test(row) ? row : null;
  }, timeoutMs);
}
async function currentRevision() {
  return Number(
    await sql(`SELECT COALESCE(revision,0) FROM persistent_agent_state WHERE char_id=${primary.charId}`),
  );
}
// Direct canonical command enqueue, used only for negative cases the Web route
// intentionally refuses to reach (missing/unusable rows). Same transport table
// and contract as the Web path; no OpenKore and no @ command.
async function queueDirect(action, payloadObject) {
  const revision = await currentRevision();
  const id = randomUUID();
  const payload = JSON.stringify(payloadObject);
  await sql(
    `INSERT INTO persistent_agent_command (command_id,char_id,action,payload,payload_hash,expected_revision,command_status,requested_at) VALUES ('${id}',${primary.charId},'${action}','${payload.replace(/'/g, "''")}','0000000000000000000000000000000000000000000000000000000000000000',${revision},'QUEUED',CURRENT_TIMESTAMP(3));`,
  );
  return id;
}

const session = makeSession();
const summary = { checks: 0 };
let state = null;
async function refreshState() {
  const { status, body } = await session.call('/api/state?view=full');
  assert.equal(status, 200, `state status ${status}`);
  state = body;
  return state;
}
function inventoryRow(itemId, predicate = () => true) {
  return (state?.inventory ?? []).find((row) => Number(row.itemId) === itemId && predicate(row));
}
function statRow(stat) {
  return Number(state?.character?.[stat]);
}
async function waitForStat(stat, minimum) {
  return await waitFor(`stat ${stat} >= ${minimum}`, async () => {
    await refreshState();
    return statRow(stat) >= minimum ? statRow(stat) : null;
  }, 30000);
}
async function waitForSkillLevel(skillId, minimum) {
  return await waitFor(`skill ${skillId} >= ${minimum}`, async () => {
    await refreshState();
    const skill = (state?.derived?.skills ?? []).find((entry) => Number(entry.id) === skillId);
    return Number(skill?.level ?? 0) >= minimum ? Number(skill.level) : null;
  }, 30000);
}

try {
  await check('login', async () => {
    await login(session);
    return `cookie=${session.cookie().slice(0, 12)}…`;
  });

  await check('server_agent_read_model_source', async () => {
    await refreshState();
    assert.equal(state?.derived?.serverAgentReadModel, true, 'SERVER_AGENT read model not used');
    return `liveSource=${state.derived.liveSource}`;
  });

  await check('initial_fixture_visible', async () => {
    const potion = inventoryRow(POTION_ITEM_ID, (row) => row.amount > 0);
    const fabre = inventoryRow(FABRE_CARD_ID, (row) => row.amount > 0);
    assert.ok(potion, 'potion missing');
    assert.ok(fabre, 'fabre card missing');
    assert.ok(Number(state.character.statusPoint) > 0, 'status points missing');
    assert.ok(Number(state.derived.skillPoint) > 0, 'skill points missing');
    return `str=${state.character.str} sp=${state.character.statusPoint} skillPoint=${state.derived.skillPoint}`;
  });

  // ---------------------------- STAT POINT --------------------------------
  await check('web_stat_point_confirmed', async () => {
    const before = statRow('str');
    const beforePoints = Number(state.character.statusPoint);
    const { status, body } = await session.call('/api/status-point', {
      method: 'POST',
      body: JSON.stringify({ stat: 'str', commandId: randomUUID() }),
    });
    assert.equal(status, 202, `status-point status ${status}`);
    assert.ok(body?.commandId, 'commandId missing');
    const outcome = await waitForCommand(body.commandId);
    assert.ok(outcome.startsWith('CONFIRMED|'), `stat outcome ${outcome}`);
    const after = await waitForStat('str', before + 1);
    await refreshState();
    assert.ok(Number(state.character.statusPoint) < beforePoints, 'status points did not decrease');
    return `str ${before}->${after} points ${beforePoints}->${state.character.statusPoint} ${outcome}`;
  });

  await check('web_stat_point_insufficient_rejected', async () => {
    // The fixture budget is deliberately small; keep asking until rAthena
    // refuses because no affordable point cost remains.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const { status, body } = await session.call('/api/status-point', {
        method: 'POST',
        body: JSON.stringify({ stat: 'str', commandId: randomUUID() }),
      });
      assert.equal(status, 202, `status-point status ${status}`);
      const outcome = await waitForCommand(body.commandId);
      if (outcome === 'REJECTED|insufficient_status_points') return `rejected=${outcome}`;
      assert.ok(outcome.startsWith('CONFIRMED|'), `unexpected outcome ${outcome}`);
    }
    throw new Error('insufficient_status_points never observed');
  });

  await check('web_stat_point_invalid_stat_rejected', async () => {
    const { status } = await session.call('/api/status-point', {
      method: 'POST',
      body: JSON.stringify({ stat: 'cha', commandId: randomUUID() }),
    });
    assert.ok([400, 422].includes(status), `invalid stat status ${status}`);
    return `http=${status}`;
  });

  // ---------------------------- SKILL POINT -------------------------------
  await check('web_skill_point_confirmed', async () => {
    await refreshState();
    const beforeLevel = Number(
      (state.derived.skills ?? []).find((entry) => Number(entry.id) === 1)?.level ?? 0,
    );
    const beforePoints = Number(state.derived.skillPoint);
    const { status, body } = await session.call('/api/skill-point', {
      method: 'POST',
      body: JSON.stringify({ skillId: 1, commandId: randomUUID() }),
    });
    assert.equal(status, 202, `skill-point status ${status}`);
    const outcome = await waitForCommand(body.commandId);
    assert.ok(outcome.startsWith('CONFIRMED|'), `skill outcome ${outcome}`);
    const afterLevel = await waitForSkillLevel(1, beforeLevel + 1);
    await refreshState();
    assert.ok(Number(state.derived.skillPoint) < beforePoints, 'skill point did not decrease');
    return `NV_BASIC ${beforeLevel}->${afterLevel} points ${beforePoints}->${state.derived.skillPoint}`;
  });

  await check('web_skill_point_tree_authority_rejected', async () => {
    // A Novice may own skill points, but the native job skill tree does not
    // grant MG_FIREBOLT, so the prerequisite/class authority rejects it.
    const { status, body } = await session.call('/api/skill-point', {
      method: 'POST',
      body: JSON.stringify({ skillId: NOT_LEARNABLE_SKILL_ID, commandId: randomUUID() }),
    });
    assert.equal(status, 202, `skill-point status ${status}`);
    const outcome = await waitForCommand(body.commandId);
    assert.equal(outcome, 'REJECTED|skill_not_learnable', `skill tree outcome ${outcome}`);
    return `rejected=${outcome}`;
  });

  // ------------------------------ USE ITEM --------------------------------
  await check('web_use_item_confirmed', async () => {
    await refreshState();
    const potion = inventoryRow(POTION_ITEM_ID, (row) => row.amount > 0);
    assert.ok(potion, 'potion missing');
    const beforeAmount = Number(potion.amount);
    const { status, body } = await session.call('/api/item-action', {
      method: 'POST',
      body: JSON.stringify({
        action: 'use',
        itemId: POTION_ITEM_ID,
        inventoryIndex: potion.inventoryIndex,
        inventoryGeneration: potion.inventoryGeneration,
        commandId: randomUUID(),
      }),
    });
    assert.equal(status, 202, `use status ${status}`);
    const outcome = await waitForCommand(body.commandId);
    assert.ok(outcome.startsWith('CONFIRMED|'), `use outcome ${outcome}`);
    await waitFor('potion consumed', async () => {
      await refreshState();
      const after = inventoryRow(POTION_ITEM_ID);
      return !after || Number(after.amount) < beforeAmount ? true : null;
    }, 20000);
    return `amount ${beforeAmount} -> ${inventoryRow(POTION_ITEM_ID)?.amount ?? 0} ${outcome}`;
  });

  await check('web_use_item_stale_inventory_rejected', async () => {
    await refreshState();
    const potion = inventoryRow(POTION_ITEM_ID, (row) => row.amount > 0);
    assert.ok(potion, 'potion missing for stale test');
    const { status, body } = await session.call('/api/item-action', {
      method: 'POST',
      body: JSON.stringify({
        action: 'use',
        itemId: POTION_ITEM_ID,
        inventoryIndex: potion.inventoryIndex,
        inventoryGeneration: Number(potion.inventoryGeneration) + 999,
        commandId: randomUUID(),
      }),
    });
    assert.equal(status, 202, `stale use status ${status}`);
    const outcome = await waitForCommand(body.commandId);
    assert.equal(outcome, 'REJECTED|stale_inventory', `stale outcome ${outcome}`);
    return `rejected=${outcome}`;
  });

  await check('use_item_not_found_rejected', async () => {
    const id = await queueDirect('use_item', { itemId: MISSING_ITEM_ID });
    const outcome = await waitForCommand(id);
    assert.equal(outcome, 'REJECTED|item_not_found', `outcome ${outcome}`);
    return `rejected=${outcome}`;
  });

  await check('use_item_not_usable_rejected', async () => {
    const id = await queueDirect('use_item', { itemId: KNIFE_ITEM_ID });
    const outcome = await waitForCommand(id);
    assert.equal(outcome, 'REJECTED|item_not_usable', `outcome ${outcome}`);
    return `rejected=${outcome}`;
  });

  // ----------------------------- CARD INSERT ------------------------------
  await check('web_card_insert_confirmed', async () => {
    await refreshState();
    const card = inventoryRow(FABRE_CARD_ID, (row) => row.amount > 0);
    const target = inventoryRow(
      KNIFE_ITEM_ID,
      (row) => !row.equipped && row.identified && Number(row.cardIds?.[0] ?? 0) === 0,
    );
    assert.ok(card, 'fabre card missing');
    assert.ok(target, 'unequipped identified knife missing');
    const { status, body } = await session.call('/api/item-action', {
      method: 'POST',
      body: JSON.stringify({
        action: 'card',
        itemId: card.itemId,
        inventoryIndex: card.inventoryIndex,
        cardItemId: card.itemId,
        cardInventoryIndex: card.inventoryIndex,
        targetItemId: target.itemId,
        targetInventoryIndex: target.inventoryIndex,
        inventoryGeneration: target.inventoryGeneration,
        commandId: randomUUID(),
      }),
    });
    assert.equal(status, 202, `card status ${status}`);
    const outcome = await waitForCommand(body.commandId);
    assert.ok(outcome.startsWith('CONFIRMED|'), `card outcome ${outcome}`);
    await waitFor('card visible on target', async () => {
      await refreshState();
      const after = inventoryRow(KNIFE_ITEM_ID, (row) => row.inventoryIndex === target.inventoryIndex);
      return after && Number(after.cardIds?.[0] ?? 0) === FABRE_CARD_ID ? true : null;
    }, 30000);
    return `target index=${target.inventoryIndex} card=${FABRE_CARD_ID} ${outcome}`;
  });

  await check('web_card_insert_incompatible_rejected', async () => {
    await refreshState();
    const card = inventoryRow(PORING_CARD_ID, (row) => row.amount > 0);
    const target = inventoryRow(KNIFE_ITEM_ID, (row) => !row.equipped && row.identified);
    assert.ok(card && target, 'incompatible fixture missing');
    const { status, body } = await session.call('/api/item-action', {
      method: 'POST',
      body: JSON.stringify({
        action: 'card',
        itemId: card.itemId,
        inventoryIndex: card.inventoryIndex,
        cardItemId: card.itemId,
        cardInventoryIndex: card.inventoryIndex,
        targetItemId: target.itemId,
        targetInventoryIndex: target.inventoryIndex,
        inventoryGeneration: target.inventoryGeneration,
        commandId: randomUUID(),
      }),
    });
    assert.equal(status, 202, `card status ${status}`);
    const outcome = await waitForCommand(body.commandId);
    assert.equal(outcome, 'REJECTED|card_incompatible', `outcome ${outcome}`);
    return `rejected=${outcome}`;
  });

  await check('web_card_insert_not_card_rejected', async () => {
    await refreshState();
    const potion = inventoryRow(POTION_ITEM_ID, (row) => row.amount > 0);
    const target = inventoryRow(KNIFE_ITEM_ID, (row) => !row.equipped && row.identified);
    assert.ok(potion && target, 'not-card fixture missing');
    const { status, body } = await session.call('/api/item-action', {
      method: 'POST',
      body: JSON.stringify({
        action: 'card',
        itemId: potion.itemId,
        inventoryIndex: potion.inventoryIndex,
        cardItemId: potion.itemId,
        cardInventoryIndex: potion.inventoryIndex,
        targetItemId: target.itemId,
        targetInventoryIndex: target.inventoryIndex,
        inventoryGeneration: target.inventoryGeneration,
        commandId: randomUUID(),
      }),
    });
    assert.equal(status, 202, `card status ${status}`);
    const outcome = await waitForCommand(body.commandId);
    assert.equal(outcome, 'REJECTED|card_not_card', `outcome ${outcome}`);
    return `rejected=${outcome}`;
  });

  await check('card_insert_no_free_slot_rejected', async () => {
    await refreshState();
    const card = inventoryRow(FABRE_CARD_ID, (row) => row.amount > 0);
    const target = inventoryRow(
      KNIFE_ITEM_ID,
      (row) => Number(row.cardIds?.filter((id) => Number(id) > 0)?.length ?? 0) >= 3,
    );
    assert.ok(card && target, 'no-free-slot fixture missing');
    const id = await queueDirect('card_insert', {
      cardItemId: Number(card.itemId),
      cardInventoryIndex: Number(card.inventoryIndex),
      targetItemId: Number(target.itemId),
      targetInventoryIndex: Number(target.inventoryIndex),
      inventoryGeneration: Number(target.inventoryGeneration ?? 0),
    });
    const outcome = await waitForCommand(id);
    assert.equal(outcome, 'REJECTED|no_free_card_slot', `outcome ${outcome}`);
    return `rejected=${outcome}`;
  });

  await check('card_insert_target_equipped_rejected', async () => {
    await refreshState();
    const card = inventoryRow(FABRE_CARD_ID, (row) => row.amount > 0);
    const target = inventoryRow(KNIFE_ITEM_ID, (row) => row.equipped);
    assert.ok(card && target, 'equipped fixture missing');
    const id = await queueDirect('card_insert', {
      cardItemId: Number(card.itemId),
      cardInventoryIndex: Number(card.inventoryIndex),
      targetItemId: Number(target.itemId),
      targetInventoryIndex: Number(target.inventoryIndex),
      inventoryGeneration: Number(target.inventoryGeneration ?? 0),
    });
    const outcome = await waitForCommand(id);
    assert.equal(outcome, 'REJECTED|target_equipped', `outcome ${outcome}`);
    return `rejected=${outcome}`;
  });

  await check('card_insert_target_not_identified_rejected', async () => {
    await refreshState();
    const card = inventoryRow(FABRE_CARD_ID, (row) => row.amount > 0);
    const target = inventoryRow(KNIFE_ITEM_ID, (row) => !row.identified);
    assert.ok(card && target, 'unidentified fixture missing');
    const id = await queueDirect('card_insert', {
      cardItemId: Number(card.itemId),
      cardInventoryIndex: Number(card.inventoryIndex),
      targetItemId: Number(target.itemId),
      targetInventoryIndex: Number(target.inventoryIndex),
      inventoryGeneration: Number(target.inventoryGeneration ?? 0),
    });
    const outcome = await waitForCommand(id);
    assert.equal(outcome, 'REJECTED|target_not_identified', `outcome ${outcome}`);
    return `rejected=${outcome}`;
  });

  await check('card_insert_stale_inventory_rejected', async () => {
    await refreshState();
    const card = inventoryRow(FABRE_CARD_ID, (row) => row.amount > 0);
    const target = inventoryRow(KNIFE_ITEM_ID, (row) => !row.equipped && row.identified);
    assert.ok(card && target, 'stale card fixture missing');
    const id = await queueDirect('card_insert', {
      cardItemId: Number(card.itemId),
      cardInventoryIndex: Number(card.inventoryIndex),
      targetItemId: Number(target.itemId),
      targetInventoryIndex: Number(target.inventoryIndex),
      inventoryGeneration: Number(target.inventoryGeneration ?? 0) + 999,
    });
    const outcome = await waitForCommand(id);
    assert.equal(outcome, 'REJECTED|stale_inventory', `outcome ${outcome}`);
    return `rejected=${outcome}`;
  });

  // --------------------------- STATUS RESET -------------------------------
  await check('web_status_reset_policy_blocked', async () => {
    const { status, body } = await session.call('/api/status-reset', { method: 'POST' });
    assert.equal(status, 409, `reset status ${status}`);
    assert.equal(
      body?.code,
      'STATUS_RESET_PRODUCT_POLICY_REQUIRED',
      `reset code ${body?.code}`,
    );
    return `http=409 code=${body.code}`;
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
    const { readdir } = await import('node:fs/promises');
    const root = process.env.P2G_INSTANCE_ROOT ?? '';
    let statusFiles = 0;
    try {
      const entries = await readdir(root, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const inner = await readdir(join(root, entry.name)).catch(() => []);
          if (inner.includes('status.json')) statusFiles += 1;
        }
      }
    } catch {}
    assert.equal(statusFiles, 0, `unexpected status.json files=${statusFiles}`);
    return `statusJsonFiles=${statusFiles}`;
  });

  summary.checks = checks.length;
  summary.failures = checks.filter((entry) => !entry.ok).length;
  console.log(`P2G_ACCEPTANCE ${checks.length - summary.failures}/${checks.length} PASS`);
} catch (error) {
  summary.checks = checks.length;
  summary.failures = checks.filter((entry) => !entry.ok).length + 1;
  console.log(`P2G_ACCEPTANCE_EXCEPTION ${error?.stack ?? error}`);
}

console.log(JSON.stringify({ summary, checks }, null, 2));
