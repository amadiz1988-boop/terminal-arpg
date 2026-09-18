// P2F-HEADLESS-WEB-READ-MODEL runtime acceptance (ISOLATED STACK ONLY).
//
// Proves that a SERVER_AGENT (OpenKore controller count = 0) character exposes an
// authoritative Web read model and that Web equip/unequip uses that authoritative
// identity over persistent_agent_command. No OpenKore status.json is used here:
// the dashboard instance root is isolated and the character has no worker.
//
// Environment is supplied by the orchestrating PowerShell harness. Never touches
// production (origin, database and ids all come from the environment).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const origin = process.env.P2F_ORIGIN ?? 'http://127.0.0.1:8802';
const database = process.env.P2F_DB ?? 'test_web_canary';
const dbPort = process.env.P2F_DB_PORT ?? '3307';
const dbUser = process.env.P2F_DB_USER ?? 'rathena_local';
const dbPassword = process.env.P2F_DB_PASSWORD ?? '';
const password = process.env.P2F_PASSWORD ?? 'pr3bIsoTest1';
const mapLogPath = process.env.P2F_MAP_LOG ?? '';

const primary = {
  username: process.env.P2F_USERNAME ?? 'edentest0912a',
  charId: Number(process.env.P2F_CHAR_ID ?? 150067),
  accountId: Number(process.env.P2F_AID ?? 2000099),
  peerCharId: Number(process.env.P2F_PEER_CHAR_ID ?? 150032),
  equipItemId: Number(process.env.P2F_EQUIP_ITEM_ID ?? 1201),
  map: process.env.P2F_MAP ?? 'prt_fild07',
};

const expectedStats = {
  str: Number(process.env.P2F_STAT_STR ?? 50),
  agi: Number(process.env.P2F_STAT_AGI ?? 30),
  vit: Number(process.env.P2F_STAT_VIT ?? 99),
  int: Number(process.env.P2F_STAT_INT ?? 1),
  dex: Number(process.env.P2F_STAT_DEX ?? 80),
  luk: Number(process.env.P2F_STAT_LUK ?? 1),
  statusPoint: Number(process.env.P2F_STATUS_POINT ?? 76),
  skillPoint: Number(process.env.P2F_SKILL_POINT ?? 4),
};
const expectedSkillHandle = process.env.P2F_SKILL_HANDLE ?? 'NV_BASIC';
const expectedQuestId = Number(process.env.P2F_QUEST_ID ?? 1100);
const expectedQuestGoal = Number(process.env.P2F_QUEST_GOAL ?? 20);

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

async function waitFor(label, fn, timeoutMs = 120000, intervalMs = 700) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await sleep(intervalMs);
  }
  throw new Error(`${label} timed out`);
}

let mapLogCache = '';
async function mapLog() {
  const { readFile } = await import('node:fs/promises');
  try {
    mapLogCache = await readFile(mapLogPath, 'utf8');
  } catch {}
  return mapLogCache;
}
async function waitForMapToken(token, timeoutMs = 60000) {
  return await waitFor(`map token ${token}`, async () => (await mapLog()).includes(token), timeoutMs);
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

const session = makeSession();
const summary = { checks: 0 };

try {
  await check('login', async () => {
    await login(session);
    return `cookie=${session.cookie().slice(0, 12)}…`;
  });

  // ---------------- READ MODEL: static projections ----------------
  let state = null;
  await check('api_state_full', async () => {
    const { status, body } = await session.call(`/api/state?view=full`);
    assert.equal(status, 200, `status ${status}`);
    state = body;
    assert.ok(state.character, 'character missing');
    return `char=${state.character.name} class=${state.character.classId}`;
  });

  await check('server_agent_read_model_source', async () => {
    assert.equal(
      state?.derived?.serverAgentReadModel,
      true,
      'SERVER_AGENT read model source not used',
    );
    assert.equal(
      state?.derived?.liveSource,
      'rathena.persistent_agent.live_status',
      'unexpected live source',
    );
    return `liveSource=${state.derived.liveSource}`;
  });

  await check('web_status_visible', async () => {
    const c = state.character;
    for (const key of ['str', 'agi', 'vit', 'int', 'dex', 'luk']) {
      assert.equal(Number(c[key]), expectedStats[key], `${key} mismatch`);
    }
    assert.equal(Number(c.statusPoint), expectedStats.statusPoint, 'statusPoint mismatch');
    assert.equal(Number(c.skillPoint), expectedStats.skillPoint, 'skillPoint mismatch');
    return `str=${c.str} agi=${c.agi} vit=${c.vit} int=${c.int} dex=${c.dex} luk=${c.luk} sp=${c.statusPoint}`;
  });

  await check('web_skills_visible', async () => {
    const skills = state?.derived?.skills ?? [];
    assert.ok(Array.isArray(skills) && skills.length > 0, 'skills missing');
    const basic = skills.find((skill) => skill.handle === expectedSkillHandle);
    assert.ok(basic, `${expectedSkillHandle} missing`);
    assert.ok(Number(basic.level) > 0, 'skill level not projected');
    return `skills=${skills.length} ${expectedSkillHandle}=lv${basic.level}`;
  });

  await check('web_inventory_authoritative_identity', async () => {
    const items = state?.inventory ?? [];
    assert.ok(items.length >= 3, `inventory too small (${items.length})`);
    const weapon = items.find((item) => Number(item.itemId) === primary.equipItemId);
    assert.ok(weapon, `item ${primary.equipItemId} missing`);
    assert.ok(Number.isInteger(weapon.inventoryIndex), 'inventoryIndex not projected');
    assert.ok(
      Number.isInteger(weapon.inventoryGeneration) && weapon.inventoryGeneration >= 1,
      'inventoryGeneration not projected',
    );
    assert.equal(weapon.binId, null, 'OpenKore binId must not be the identity');
    return `item=${weapon.itemId} index=${weapon.inventoryIndex} generation=${weapon.inventoryGeneration}`;
  });

  await check('web_nearby_players_visible', async () => {
    const players = state?.derived?.players ?? [];
    const peer = players.find((player) => Number(player.id) === primary.peerCharId);
    assert.ok(peer, `peer ${primary.peerCharId} not projected (players=${JSON.stringify(players)})`);
    return `players=${players.length} peer=${peer.id}@${peer.x},${peer.y}`;
  });

  await check('web_quest_projection_available', async () => {
    const missions = state?.derived?.questMissions ?? [];
    const mission = missions.find((entry) => Number(entry.goal) === expectedQuestGoal);
    assert.ok(mission, `quest ${expectedQuestId} not projected`);
    return `quests=${missions.length} goal=${mission.goal} count=${mission.count}`;
  });

  await check('read_model_db_rows', async () => {
    const charRow = await sql(
      `SELECT str,agi,vit,\`int\`,dex,luk,status_point,skill_point,inventory_generation FROM persistent_agent_live_character WHERE char_id=${primary.charId}`,
    );
    assert.ok(charRow, 'live_character row missing');
    const [cstr, cagi, cvit, cint, cdex, cluk, csp, cskp, cgen] = charRow.split('\t');
    assert.equal(Number(cstr), expectedStats.str);
    assert.equal(Number(cint), expectedStats.int);
    assert.ok(Number(cgen) >= 1, 'inventory_generation not exported');
    const inv = await sql(
      `SELECT COUNT(*), MAX(inventory_index), MAX(inventory_generation) FROM persistent_agent_live_inventory WHERE char_id=${primary.charId}`,
    );
    const [invCount, maxIndex, maxGen] = inv.split('\t');
    assert.ok(Number(invCount) >= 3, `live_inventory rows=${invCount}`);
    assert.ok(Number(maxIndex) >= 0, 'inventory_index missing');
    const skills = await sql(
      `SELECT handle,level FROM persistent_agent_live_skill WHERE char_id=${primary.charId}`,
    );
    assert.ok(skills.includes(expectedSkillHandle), 'skill row missing');
    const quest = await sql(
      `SELECT state,mob_id,goal,count1 FROM persistent_agent_live_quest WHERE char_id=${primary.charId} AND quest_id=${expectedQuestId}`,
    );
    assert.ok(quest, 'quest row missing');
    const [qstate, qmob, qgoal, qcount] = quest.split('\t');
    assert.equal(Number(qstate), 1, 'quest state not active');
    assert.equal(Number(qgoal), expectedQuestGoal, 'quest goal mismatch');
    return `inv=${invCount} gen=${cgen} goal=${qgoal} count=${qcount} mob=${qmob}`;
  });

  // ---------------- READ MODEL: combat (monsters) ----------------
  await check('web_nearby_monsters_visible', async () => {
    let monsters = state?.derived?.monsters ?? [];
    if (!monsters.length) {
      // The farm tick refreshes the read model; re-read once after farming starts.
      await sleep(2000);
      const { body } = await session.call(`/api/state?view=full`);
      state = body;
      monsters = state?.derived?.monsters ?? [];
    }
    assert.ok(monsters.length > 0, 'no nearby monsters projected');
    const entityRow = await sql(
      `SELECT COUNT(*) FROM persistent_agent_live_entity WHERE char_id=${primary.charId} AND entity_kind='MONSTER'`,
    );
    assert.ok(Number(entityRow) > 0, 'no MONSTER rows in read model');
    return `webMonsters=${monsters.length} dbMonsters=${entityRow}`;
  });

  // ---------------- WEB EQUIP / UNEQUIP over persistent_agent_command -------
  function inventoryEntry() {
    return (state?.inventory ?? []).find(
      (item) => Number(item.itemId) === primary.equipItemId,
    );
  }
  async function refreshState() {
    const { body } = await session.call(`/api/state?view=full`);
    state = body;
  }

  // Equipment actions are only stable while the authoritative inventory is not
  // being mutated by loot/recovery. Quiesce the agent (nearest legal state), as
  // the accepted P2D equipment flow does.
  await check('web_agent_idle_before_equipment', async () => {
    await waitFor('farm active', async () => {
      const { status: controllerStatus, body } = await session.call(
        `/api/ro/agents/${primary.charId}/controller`,
      );
      return controllerStatus === 200 && body?.actions?.stopFarm === true;
    }, 60000);
    const { status } = await session.call('/api/automation', {
      method: 'POST',
      body: JSON.stringify({ action: 'stop' }),
    });
    assert.equal(status, 202, `automation stop status ${status}`);
    await waitFor('agent idle', async () => {
      const { status: controllerStatus, body } = await session.call(
        `/api/ro/agents/${primary.charId}/controller`,
      );
      return (
        controllerStatus === 200 &&
        String(body?.agentMode ?? '') === 'PERSISTENT_IDLE'
      );
    }, 30000);
    await sleep(2000);
    await refreshState();
    return 'PERSISTENT_IDLE';
  });

  await check('web_unequip_headless', async () => {
    let outcome = '';
    let lastCommand = '';
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await refreshState();
      const item = inventoryEntry();
      assert.ok(item, 'equipment item missing');
      assert.equal(item.equipped, true, 'fixture item is not equipped');
      const { status, body } = await session.call('/api/item-action', {
        method: 'POST',
        body: JSON.stringify({
          action: 'unequip',
          itemId: item.itemId,
          inventoryIndex: item.inventoryIndex,
          inventoryGeneration: item.inventoryGeneration,
          commandId: randomUUID(),
          characterId: primary.charId,
          expectedRevision: item.inventoryGeneration,
        }),
      });
      assert.equal(status, 202, `item-action status ${status}`);
      assert.ok(body?.commandId, 'commandId missing from response');
      lastCommand = body.commandId;
      outcome = await waitForCommand(body.commandId);
      if (outcome.startsWith('CONFIRMED|')) break;
      if (outcome !== 'REJECTED|stale_inventory') break;
      await sleep(1200);
    }
    assert.ok(outcome.startsWith('CONFIRMED|'), `unequip outcome ${outcome}`);
    await waitFor('inventory unequip visible', async () => {
      await refreshState();
      const after = inventoryEntry();
      return after && after.equipped === false;
    }, 20000);
    return `command=${lastCommand}`;
  });

  await check('web_equip_headless', async () => {
    let outcome = '';
    let lastCommand = '';
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await refreshState();
      const item = inventoryEntry();
      assert.ok(item, 'equipment item missing');
      assert.equal(item.equipped, false, 'item still equipped before re-equip');
      const { status, body } = await session.call('/api/item-action', {
        method: 'POST',
        body: JSON.stringify({
          action: 'equip',
          itemId: item.itemId,
          inventoryIndex: item.inventoryIndex,
          inventoryGeneration: item.inventoryGeneration,
          commandId: randomUUID(),
          characterId: primary.charId,
          expectedRevision: item.inventoryGeneration,
        }),
      });
      assert.equal(status, 202, `item-action status ${status}`);
      lastCommand = body.commandId;
      outcome = await waitForCommand(body.commandId);
      if (outcome.startsWith('CONFIRMED|')) break;
      if (outcome !== 'REJECTED|stale_inventory') break;
      await sleep(1200);
    }
    assert.ok(outcome.startsWith('CONFIRMED|'), `equip outcome ${outcome}`);
    await waitFor('inventory equip visible', async () => {
      await refreshState();
      const after = inventoryEntry();
      return after && after.equipped === true;
    }, 20000);
    return `command=${lastCommand}`;
  });

  await check('web_stale_inventory_rejected', async () => {
    await refreshState();
    const item = inventoryEntry();
    assert.ok(item);
    const { status, body } = await session.call('/api/item-action', {
      method: 'POST',
      body: JSON.stringify({
        action: 'unequip',
        itemId: item.itemId,
        inventoryIndex: item.inventoryIndex,
        inventoryGeneration: Number(item.inventoryGeneration) + 999,
        commandId: randomUUID(),
        characterId: primary.charId,
        expectedRevision: Number(item.inventoryGeneration) + 999,
      }),
    });
    // The Dashboard may accept the command into the queue; the map-server must
    // reject it as stale_inventory rather than acting on the wrong slot.
    if (status === 202 && body?.commandId) {
      const outcome = await waitForCommand(body.commandId);
      assert.equal(outcome, 'REJECTED|stale_inventory', `stale outcome ${outcome}`);
      return `rejected=${outcome}`;
    }
    assert.ok([400, 409, 422].includes(status), `unexpected status ${status}`);
    return `http=${status}`;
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
    // The dashboard instance root is isolated and contains no status.json for
    // this character; the read model must have been used instead.
    const { readdir } = await import('node:fs/promises');
    const root = process.env.P2F_INSTANCE_ROOT ?? '';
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
  console.log(
    `P2F_ACCEPTANCE ${checks.length - summary.failures}/${checks.length} PASS`,
  );
} catch (error) {
  summary.checks = checks.length;
  summary.failures = checks.filter((entry) => !entry.ok).length + 1;
  console.log(`P2F_ACCEPTANCE_EXCEPTION ${error?.stack ?? error}`);
}

console.log(JSON.stringify({ summary, checks }, null, 2));
process.exit(summary.failures === 0 ? 0 : 1);
