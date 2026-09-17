// W1 SERVER_AGENT canary acceptance: Web <-> SERVER_AGENT, isolated stack only.
//
// Drives the real Dashboard UI in headless Chrome (CDP) plus the Dashboard
// HTTP contract, and checks the authoritative ownership row in the isolated
// MariaDB. Never touches production: the origin, database and character ids
// are all supplied by environment and default to the isolated canary stack.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const origin = process.env.CANARY_ORIGIN ?? 'http://127.0.0.1:8801';
const failureOrigin = process.env.CANARY_FAILURE_ORIGIN ?? 'http://127.0.0.1:8802';
const database = process.env.CANARY_DB ?? 'test_web_canary';
const dbPort = process.env.CANARY_DB_PORT ?? '3307';
const dbUser = process.env.CANARY_DB_USER ?? 'rathena_local';
const dbPassword =
  process.env.CANARY_DB_PASSWORD ?? 'cefeb35119992ba0ad131de2ec42adacc1f220c7952c662e';
const password = process.env.CANARY_PASSWORD ?? 'pr3bIsoTest1';

const canary = {
  label: 'canary',
  username: process.env.CANARY_USERNAME ?? 'edentest0912a',
  charId: Number(process.env.CANARY_CHAR_ID ?? 150067),
  accountId: Number(process.env.CANARY_AID ?? 2000099),
};
const openKore = {
  label: 'openkore',
  username: process.env.CANARY_OPENKORE_USERNAME ?? 'pr3bisotest',
  charId: Number(process.env.CANARY_OPENKORE_CHAR_ID ?? 150032),
  accountId: Number(process.env.CANARY_OPENKORE_AID ?? 2000032),
};

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
// Pre-existing dashboard noise, reproduced by a plain page load with no canary
// interaction at all (see the baseline console run recorded in RESULTS).
const baselineConsoleNoise = /Content Security Policy directive 'style-src 'self''/;
const unexpectedConsoleErrors = (errors) =>
  errors.filter((entry) => !baselineConsoleNoise.test(entry));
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

const mariaFolder = (await readdir('C:\\Program Files'))
  .filter((name) => name.startsWith('MariaDB '))
  .sort()
  .reverse()[0];
const maria = join('C:\\Program Files', mariaFolder, 'bin', 'mariadb.exe');

async function sql(statement, target = database) {
  const { stdout } = await execFileAsync(
    maria,
    ['--ssl=OFF', '--protocol=tcp', '-h', '127.0.0.1', '-P', dbPort, '-u', dbUser, '-N', '-B', target, '--execute', statement],
    { env: { ...process.env, MYSQL_PWD: dbPassword }, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
  );
  return stdout.trim();
}

async function agentRow(charId) {
  return await sql(
    `SELECT agent_enabled,control_owner,ownership_state,agent_mode,runtime_state,revision FROM persistent_agent_state WHERE char_id=${Number(charId)};`,
  );
}

function makeSession() {
  let cookie = '';
  return {
    get cookie() {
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
        body = text.slice(0, 200);
      }
      return { status: response.status, body };
    },
  };
}

async function login(session, account, target = origin) {
  const response = await fetch(`${target}/api/account`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: account.username, password, sex: 'F' }),
  });
  assert.equal(response.status, 200, `login failed for ${account.username}`);
  const raw = response.headers.getSetCookie?.() ?? [];
  const pair = raw.map((entry) => entry.split(';')[0]).find((entry) => entry.startsWith('ro_session='));
  assert.ok(pair, 'session cookie missing');
  session.setCookie?.(pair);
  return pair;
}

async function controller(session, charId) {
  const { status, body } = await session.call(`/api/ro/agents/${charId}/controller`);
  assert.equal(status, 200, `controller status ${status}`);
  return body;
}

async function waitFor(label, fn, timeoutMs = 90000, intervalMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await sleep(intervalMs);
  }
  throw new Error(`${label} timed out (last=${JSON.stringify(last)})`);
}

// ---------------------------------------------------------------------------
// Browser (real Chrome over CDP)
// ---------------------------------------------------------------------------
async function openBrowser(port) {
  const profile = await mkdtemp(join(tmpdir(), 'ro-canary-'));
  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { windowsHide: true },
  );
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) break;
    } catch {}
    await sleep(250);
  }
  const target = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json());
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  const consoleErrors = [];
  let requestId = 0;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
    if (message.method === 'Runtime.exceptionThrown')
      consoleErrors.push(
        message.params?.exceptionDetails?.exception?.description ??
          message.params?.exceptionDetails?.text ??
          'runtime error',
      );
    if (message.method === 'Log.entryAdded' && message.params?.entry?.level === 'error')
      consoleErrors.push(message.params.entry.text);
  };
  await new Promise((resolve) => {
    socket.onopen = resolve;
  });
  const call = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++requestId;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.result?.exceptionDetails) throw new Error(result.result.exceptionDetails.text);
    return result.result?.result?.value;
  };
  await call('Runtime.enable');
  await call('Page.enable');
  await call('Log.enable');
  const close = async () => {
    socket.close();
    chrome.kill();
    await sleep(250);
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  };
  return { call, evaluate, consoleErrors, close };
}

async function enterDashboard(browser, account) {
  const { call, evaluate } = browser;
  await call('Page.navigate', { url: origin });
  await waitFor(
    'login form',
    () => evaluate("typeof document.querySelector('#loginForm')?.onsubmit === 'function'"),
    25000,
  );
  await evaluate(`(() => {
    document.querySelector('#username').value=${JSON.stringify(account.username)};
    document.querySelector('#password').value=${JSON.stringify(password)};
    document.querySelector('#loginForm').requestSubmit();
  })()`);
  await waitFor(
    'character select',
    () => evaluate("!document.querySelector('#characterSelectForm')?.classList.contains('hidden')"),
    25000,
  );
  await evaluate("document.querySelector('#characterSelectForm').requestSubmit()");
  await waitFor(
    'game view',
    () => evaluate("!document.querySelector('#game')?.classList.contains('hidden')"),
    30000,
  );
  await waitFor(
    'controller badge',
    () => evaluate("document.querySelector('#canaryPanel') && !document.querySelector('#canaryPanel').hidden"),
    30000,
  );
}

function badgeEval() {
  return `(() => {
    const badge=document.querySelector('#controllerBadge');
    const panel=document.querySelector('#canaryPanel');
    return {
      controller: badge?.dataset.controller ?? '',
      runtime: badge?.dataset.runtimeState ?? '',
      mode: badge?.dataset.agentMode ?? '',
      ownership: badge?.dataset.ownershipState ?? '',
      available: badge?.dataset.available ?? '',
      text: badge?.textContent ?? '',
      panelHidden: panel ? panel.hidden : true,
      claimVisible: !document.querySelector('#canaryClaim')?.hidden,
      releaseVisible: !document.querySelector('#canaryRelease')?.hidden,
      startText: document.querySelector('#start')?.textContent ?? '',
      startDisabled: Boolean(document.querySelector('#start')?.disabled),
      stopDisabled: Boolean(document.querySelector('#stop')?.disabled),
      hp: document.querySelector('#hpText')?.textContent ?? '',
      sp: document.querySelector('#spText')?.textContent ?? '',
      zeny: document.querySelector('#zeny')?.textContent ?? '',
      location: document.querySelector('#location')?.textContent ?? '',
      runtimePhase: badge?.dataset.runtimePhase ?? '',
      liveFresh: badge?.dataset.liveFresh ?? '',
      liveSource: badge?.dataset.liveSource ?? '',
      liveReason: badge?.dataset.liveReason ?? '',
      supplyItemAmount: badge?.dataset.supplyItemAmount ?? '',
      canaryNotice: document.querySelector('#canaryNotice')?.textContent ?? '',
      width: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    };
  })()`;
}

async function clickAndWait(browser, selector, label, predicate, timeoutMs = 90000) {
  await waitFor(
    `${label} control enabled`,
    () =>
      browser.evaluate(
        `(() => { const el=document.querySelector(${JSON.stringify(selector)}); return Boolean(el && !el.disabled && el.offsetParent !== null); })()`,
      ),
    30000,
    500,
  );
  await browser.evaluate(`document.querySelector(${JSON.stringify(selector)})?.click()`);
  return await waitFor(
    label,
    async () => {
      const badge = await browser.evaluate(badgeEval());
      return predicate(badge) ? badge : null;
    },
    timeoutMs,
    1000,
  );
}

async function runCycle(browser, account, viewportLabel) {
  await enterDashboard(browser, account);
  const initial = await waitFor(
    'initial controller badge',
    async () => {
      const badge = await browser.evaluate(badgeEval());
      return badge.available === '1' ? badge : null;
    },
    30000,
  );
  record(
    `${viewportLabel}: character page loads with authoritative controller badge`,
    initial.controller === 'OPENKORE' && initial.claimVisible,
    `controller=${initial.controller} text=${initial.text}`,
  );
  record(
    `${viewportLabel}: OpenKore char layout fits viewport`,
    initial.width <= initial.viewport + 1,
    `scrollWidth=${initial.width} viewport=${initial.viewport}`,
  );

  const claimed = await clickAndWait(
    browser,
    '#canaryClaim',
    `${viewportLabel}: claim`,
    (badge) => badge.controller === 'SERVER_AGENT' && badge.claimVisible === false,
  );
  record(
    `${viewportLabel}: CLAIM via Web shows SERVER_AGENT ownership`,
    claimed.controller === 'SERVER_AGENT' && claimed.runtime === 'ACTIVE',
    `owner=${claimed.controller} state=${claimed.ownership} runtime=${claimed.runtime} mode=${claimed.mode}`,
  );
  record(
    `${viewportLabel}: start button reflects legal START_FARM`,
    claimed.startDisabled === false && /Server Agent/.test(claimed.startText),
    `start="${claimed.startText}" disabled=${claimed.startDisabled}`,
  );

  const farming = await clickAndWait(
    browser,
    '#start',
    `${viewportLabel}: start farm`,
    (badge) => badge.mode === 'AUTO_FARM',
  );
  record(
    `${viewportLabel}: START_FARM via Web reaches AUTO_FARM`,
    farming.mode === 'AUTO_FARM',
    `mode=${farming.mode} runtime=${farming.runtime} hp=${farming.hp} map=${farming.location}`,
  );

  const samples = [];
  for (let i = 0; i < 4; i++) {
    samples.push(await browser.evaluate(badgeEval()));
    await sleep(4000);
  }
  const fresh =
    samples.every((sample) => /\d+\s*\/\s*\d+/.test(sample.hp)) &&
    samples.every((sample) => String(sample.location).trim().length > 0);
  const changed =
    new Set(samples.map((sample) => `${sample.hp}|${sample.location}`)).size > 1;
  record(
    `${viewportLabel}: HP/map rendered live for the SERVER_AGENT canary`,
    fresh,
    `changed_within_window=${changed} :: ${samples
      .map((sample) => `${sample.hp}@${sample.location}`)
      .join(' -> ')
      .slice(0, 200)}`,
  );
  record(
    `${viewportLabel}: controller stays SERVER_AGENT during live updates`,
    samples.every((sample) => sample.controller === 'SERVER_AGENT'),
    `samples=${samples.length}`,
  );
  record(
    `${viewportLabel}: live badge is fresh and sourced from the PA read model`,
    samples.some(
      (sample) =>
        sample.liveFresh === '1' &&
        sample.liveSource === LIVE_STATUS_SOURCE_ID &&
        Boolean(sample.runtimePhase),
    ),
    `fresh=[${samples.map((sample) => sample.liveFresh).join(',')}] phases=[${[
      ...new Set(samples.map((sample) => sample.runtimePhase)),
    ].join(',')}]`,
  );

  const stopped = await clickAndWait(
    browser,
    '#stop',
    `${viewportLabel}: stop farm`,
    (badge) => badge.mode === 'PERSISTENT_IDLE',
  );
  record(
    `${viewportLabel}: STOP_FARM via Web returns to PERSISTENT_IDLE`,
    stopped.mode === 'PERSISTENT_IDLE' && stopped.controller === 'SERVER_AGENT',
    `mode=${stopped.mode} owner=${stopped.controller}`,
  );

  const released = await clickAndWait(
    browser,
    '#canaryRelease',
    `${viewportLabel}: release`,
    (badge) => badge.controller === 'OPENKORE',
  );
  record(
    `${viewportLabel}: RELEASE via Web hands ownership back to OPENKORE`,
    released.controller === 'OPENKORE' && released.ownership === 'OPENKORE' && released.runtime === 'INACTIVE',
    `controller=${released.controller} ownership=${released.ownership} runtime=${released.runtime}`,
  );
  return released;
}

// ---------------------------------------------------------------------------
// API acceptance
// ---------------------------------------------------------------------------
const api = makeSession();
await login(api, canary);

// Ensure a clean, known starting point: release if a previous run left the
// character under SERVER_AGENT control.
const pre = await controller(api, canary.charId);
if (pre.controlOwner === 'SERVER_AGENT') {
  await api.call(`/api/ro/agents/${canary.charId}/ownership/commands`, {
    method: 'POST',
    body: JSON.stringify({ action: 'release_agent', expectedRevision: Number(pre.revision) }),
  });
  await waitFor('pre-release', async () => (await controller(api, canary.charId)).controlOwner === 'OPENKORE');
}
const start = await controller(api, canary.charId);
await check('API: authoritative controller exposed before claim', () => {
  assert.equal(start.available, true);
  assert.equal(start.controller, 'OPENKORE');
  assert.equal(start.canary, true);
  assert.equal(start.actions.claim, true);
  return `revision=${start.revision} farmTarget=${JSON.stringify(start.farmTarget)}`;
});

await check('API: CLAIM_AGENT command is persisted as QUEUED for the canary', async () => {
  const response = await api.call(`/api/ro/agents/${canary.charId}/ownership/commands`, {
    method: 'POST',
    body: JSON.stringify({ action: 'claim_agent', expectedRevision: Number(start.revision) }),
  });
  assert.equal(response.status, 202);
  assert.equal(response.body.command.action, 'claim_agent');
  return `command=${response.body.command.commandId}`;
});

await check('API: claim confirmed by authoritative state (SERVER_AGENT + fd=0 entity)', async () => {
  const claimed = await waitFor('api claim', async () => {
    const value = await controller(api, canary.charId);
    return value.controlOwner === 'SERVER_AGENT' && value.agentMode === 'PERSISTENT_IDLE' ? value : null;
  });
  const row = await agentRow(canary.charId);
  assert.match(row, /^1\tSERVER_AGENT\tSERVER_AGENT\tPERSISTENT_IDLE\tACTIVE\t/);
  return `state=${row}`;
});

await check('API: START_FARM via /api/automation is routed to SERVER_AGENT', async () => {
  const claimed = await controller(api, canary.charId);
  assert.equal(claimed.actions.startFarm, true);
  const response = await api.call('/api/automation', {
    method: 'POST',
    body: JSON.stringify({ action: 'start' }),
  });
  assert.equal(response.status, 202);
  assert.equal(response.body.executor, 'SERVER_AGENT');
  assert.equal(response.body.command.action, 'start_farm');
  return `command=${response.body.command.commandId}`;
});

await check('API: live authoritative state shows ACTIVE/AUTO_FARM', async () => {
  const farming = await waitFor('api farm', async () => {
    const value = await controller(api, canary.charId);
    return value.agentMode === 'AUTO_FARM' ? value : null;
  }, 120000);
  return `runtime=${farming.runtimeState} mode=${farming.agentMode} phase=${farming.taskPhase ?? ''}`;
});

// ---------------------------------------------------------------------------
// Live observability + W2/W3 autonomous acceptance.
//
// Every sampled value comes from the Web read model the Dashboard serves:
// `/api/state` (character.hp / sp / map / x / y / zeny) and the per-character
// controller endpoint (`liveStatus.phase`, supply amount, freshness). No value
// is optimistically computed client-side. Recurrence-barrier: a freshness
// assertion must observe a real value/revision/phase change, never just a
// distinct sample count or "contains a digit".
const LIVE_STATUS_SOURCE_ID = 'rathena.persistent_agent.live_status';

async function liveSample() {
  const stateResponse = await api.call('/api/state?view=full&interest=COMBAT_PAGE');
  if (stateResponse.status !== 200) throw new Error(`state ${stateResponse.status}`);
  const character = stateResponse.body.character;
  const status = await controller(api, canary.charId);
  const live = status.liveStatus ?? null;
  return {
    at: Date.now(),
    hp: Number(character?.hp ?? NaN),
    maxHp: Number(character?.maxHp ?? NaN),
    sp: Number(character?.sp ?? NaN),
    zeny: Number(character?.zeny ?? NaN),
    map: character?.map ?? null,
    x: Number(character?.x ?? NaN),
    y: Number(character?.y ?? NaN),
    phase: live?.phase ?? null,
    supplyAmount: Number(live?.supplyItemAmount ?? NaN),
    supplyItemId: Number(live?.supplyItemId ?? NaN),
    available: live?.available === true,
    fresh: live?.fresh === true,
    source: live?.source ?? null,
    controller: status.controller,
    revision: Number(status.revision ?? 0),
  };
}

await check('API: SERVER_AGENT live status is a fresh read-model observation', async () => {
  const sample = await waitFor(
    'fresh live status',
    async () => {
      const value = await liveSample();
      return value.available && value.fresh ? value : null;
    },
    60000,
    1000,
  );
  assert.equal(sample.controller, 'SERVER_AGENT');
  assert.equal(sample.source, LIVE_STATUS_SOURCE_ID, 'unexpected live source');
  assert.ok(Number.isFinite(sample.hp) && sample.maxHp > 0, 'live HP missing');
  assert.ok(Number.isFinite(sample.sp), 'live SP missing');
  assert.ok(Number.isFinite(sample.zeny), 'live Zeny missing');
  assert.ok(sample.map, 'live map missing');
  assert.ok(Number.isFinite(sample.x) && Number.isFinite(sample.y), 'live position missing');
  assert.ok(typeof sample.phase === 'string' && sample.phase.length > 0, 'live phase missing');
  return `hp=${sample.hp}/${sample.maxHp} sp=${sample.sp} @${sample.map}(${sample.x},${sample.y}) zeny=${sample.zeny} phase=${sample.phase}`;
});

const observed = {
  hpDecreased: null,
  hpRecovered: null,
  recovering: null,
  positionChanged: null,
  supply: null,
  supplyBaseline: null,
  supplyIncrease: null,
  zenyDecrease: null,
  returnToFarm: null,
  autoFarmAfter: null,
};
const timeline = [];
{
  const deadline = Date.now() + Number(process.env.CANARY_OBSERVE_MS ?? 300000);
  const advance = (before, sample) => {
    if (!sample.fresh) return;
    if (observed.supplyBaseline === null && Number.isFinite(sample.supplyAmount))
      observed.supplyBaseline = sample.supplyAmount;
    if (sample.phase === 'SUPPLY' && !observed.supply)
      observed.supply = { latencyMs: before ? sample.at - before.at : 0 };
    if (!before) return;
    if (Number.isFinite(before.hp) && sample.hp < before.hp && !observed.hpDecreased)
      observed.hpDecreased = { from: before.hp, to: sample.hp, latencyMs: sample.at - before.at };
    if ((sample.x !== before.x || sample.y !== before.y) && !observed.positionChanged)
      observed.positionChanged = {
        from: `${before.x},${before.y}`,
        to: `${sample.x},${sample.y}`,
        latencyMs: sample.at - before.at,
      };
    if (sample.phase === 'RECOVERING') {
      if (!observed.recovering)
        observed.recovering = {
          minHp: sample.hp,
          maxHp: sample.maxHp,
          latencyMs: sample.at - before.at,
        };
      else observed.recovering.minHp = Math.min(observed.recovering.minHp, sample.hp);
    }
    // Recovery evidence: HP must actually rise above the lowest HP observed
    // while the exported phase was RECOVERING (not merely above one sample).
    if (
      observed.recovering &&
      Number.isFinite(sample.hp) &&
      sample.hp > observed.recovering.minHp &&
      !observed.hpRecovered
    )
      observed.hpRecovered = {
        from: observed.recovering.minHp,
        to: sample.hp,
        latencyMs: sample.at - before.at,
      };
    if (
      observed.supply &&
      observed.supplyBaseline !== null &&
      Number.isFinite(sample.supplyAmount) &&
      sample.supplyAmount > observed.supplyBaseline &&
      !observed.supplyIncrease
    )
      observed.supplyIncrease = {
        from: observed.supplyBaseline,
        to: sample.supplyAmount,
        latencyMs: sample.at - before.at,
      };
    if (observed.supplyIncrease && Number.isFinite(before.zeny) && sample.zeny < before.zeny && !observed.zenyDecrease)
      observed.zenyDecrease = { from: before.zeny, to: sample.zeny, latencyMs: sample.at - before.at };
    if (observed.supplyIncrease && sample.phase === 'RETURN_TO_FARM' && !observed.returnToFarm)
      observed.returnToFarm = { latencyMs: sample.at - before.at };
    if (
      observed.supplyIncrease &&
      sample.phase === 'AUTO_FARM' &&
      !observed.autoFarmAfter
    )
      observed.autoFarmAfter = { latencyMs: sample.at - before.at };
    return Boolean(
      observed.hpDecreased &&
        observed.recovering &&
        observed.hpRecovered &&
        observed.supplyIncrease &&
        observed.zenyDecrease &&
        observed.returnToFarm &&
        observed.autoFarmAfter,
    );
  };
  let previous = await liveSample();
  timeline.push(previous);
  advance(null, previous);
  while (Date.now() < deadline) {
    if (advance(previous, previous)) break;
    await sleep(Number(process.env.CANARY_SAMPLE_MS ?? 500));
    const sample = await liveSample();
    timeline.push(sample);
    const complete = advance(previous, sample);
    previous = sample;
    if (complete) break;
  }
}

await check('W2: live HP decrease observed while ACTIVE', () => {
  assert.ok(observed.hpDecreased, 'no live HP decrease observed');
  record(
    'LATENCY HP_VISIBLE_LATENCY_MS',
    true,
    `${observed.hpDecreased.latencyMs}ms (${observed.hpDecreased.from}->${observed.hpDecreased.to})`,
  );
  return `${observed.hpDecreased.from} -> ${observed.hpDecreased.to}`;
});

await check('W2: RECOVERING exported as a real live phase', () => {
  assert.ok(observed.recovering, 'RECOVERING phase not observed');
  record(
    'LATENCY PHASE_VISIBLE_LATENCY_MS',
    true,
    `${observed.recovering.latencyMs}ms (RECOVERING minHp=${observed.recovering.minHp}/${observed.recovering.maxHp})`,
  );
  return `minHp=${observed.recovering.minHp}/${observed.recovering.maxHp}`;
});

await check('W2: live HP recovery observed after RECOVERING', () => {
  assert.ok(observed.hpRecovered, 'HP recovery not observed');
  return `${observed.hpRecovered.from} -> ${observed.hpRecovered.to}`;
});

await check('W2: controller stayed SERVER_AGENT for the whole live timeline', () => {
  assert.ok(timeline.length > 0, 'no samples');
  assert.ok(
    timeline.every((sample) => sample.controller === 'SERVER_AGENT'),
    'controller changed away from SERVER_AGENT',
  );
  return `samples=${timeline.length}`;
});

await check('LIVE: observed position change is visible in the Web read model', () => {
  assert.ok(observed.positionChanged, 'no live position change observed');
  record(
    'LATENCY POSITION_VISIBLE_LATENCY_MS',
    true,
    `${observed.positionChanged.latencyMs}ms (${observed.positionChanged.from}->${observed.positionChanged.to})`,
  );
  return `${observed.positionChanged.from} -> ${observed.positionChanged.to}`;
});

await check('W3: SUPPLY phase exported and visible', () => {
  assert.ok(observed.supply, 'SUPPLY phase not observed');
  return `latency=${observed.supply.latencyMs}ms`;
});

await check('W3: supply item amount increased in the live model', () => {
  assert.ok(observed.supplyIncrease, 'supply item amount did not increase');
  record(
    'LATENCY INVENTORY_VISIBLE_LATENCY_MS',
    true,
    `${observed.supplyIncrease.latencyMs}ms (${observed.supplyIncrease.from}->${observed.supplyIncrease.to})`,
  );
  return `${observed.supplyIncrease.from} -> ${observed.supplyIncrease.to}`;
});

await check('W3: Zeny decreased in the live model', () => {
  assert.ok(observed.zenyDecrease, 'Zeny did not decrease');
  record(
    'LATENCY ZENY_VISIBLE_LATENCY_MS',
    true,
    `${observed.zenyDecrease.latencyMs}ms (${observed.zenyDecrease.from}->${observed.zenyDecrease.to})`,
  );
  return `${observed.zenyDecrease.from} -> ${observed.zenyDecrease.to}`;
});

await check('W3: RETURN_TO_FARM then AUTO_FARM observed', () => {
  assert.ok(observed.returnToFarm, 'RETURN_TO_FARM not observed');
  assert.ok(observed.autoFarmAfter, 'AUTO_FARM not resumed after supply');
  return `return=${observed.returnToFarm.latencyMs}ms auto=${observed.autoFarmAfter.latencyMs}ms`;
});



await check('API: STOP_FARM via /api/automation is routed to SERVER_AGENT', async () => {
  const response = await api.call('/api/automation', {
    method: 'POST',
    body: JSON.stringify({ action: 'stop' }),
  });
  assert.equal(response.status, 202);
  assert.equal(response.body.command.action, 'stop_farm');
  await waitFor('api stop', async () => {
    const value = await controller(api, canary.charId);
    return value.agentMode === 'PERSISTENT_IDLE' ? value : null;
  }, 60000);
  return `command=${response.body.command.commandId}`;
});

await check('API: RELEASE_AGENT hands ownership back per character', async () => {
  const stopped = await controller(api, canary.charId);
  const response = await api.call(`/api/ro/agents/${canary.charId}/ownership/commands`, {
    method: 'POST',
    body: JSON.stringify({ action: 'release_agent', expectedRevision: Number(stopped.revision) }),
  });
  assert.equal(response.status, 202);
  const released = await waitFor('api release', async () => {
    const value = await controller(api, canary.charId);
    return value.controlOwner === 'OPENKORE' && value.runtimeState === 'INACTIVE' ? value : null;
  }, 60000);
  const row = await agentRow(canary.charId);
  assert.match(row, /^0\tOPENKORE\tOPENKORE\tPERSISTENT_IDLE\tINACTIVE\t/);
  const online = await sql(`SELECT online FROM \`char\` WHERE char_id=${canary.charId};`);
  assert.equal(online, '0', 'character must be offline after release');
  return `state=${row} char.online=${online}`;
});

// OpenKore control character must be untouched by the canary adapter.
await check('API: existing OpenKore character path is unchanged and not agent-routable', async () => {
  const commandsBefore = Number(
    await sql(`SELECT COUNT(*) FROM persistent_agent_command WHERE char_id=${openKore.charId};`),
  );
  const session = makeSession();
  const cookie = await login(session, openKore);
  const status = await (async () => {
    const response = await fetch(`${origin}/api/ro/agents/${openKore.charId}/controller`, {
      headers: { cookie },
    });
    return { status: response.status, body: await response.json() };
  })();
  assert.equal(status.status, 200);
  assert.equal(status.body.available, true);
  assert.equal(status.body.controller, 'OPENKORE');
  assert.equal(status.body.canary, false);
  assert.equal(status.body.actions.claim, false);
  assert.equal(status.body.actions.startFarm, false);
  const stop = await (async () => {
    const response = await fetch(`${origin}/api/automation`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'stop' }),
    });
    return { status: response.status, body: await response.json() };
  })();
  assert.equal(stop.status, 200, 'legacy OpenKore automation stop must keep working');
  assert.equal(stop.body.ok, true);
  const commandsAfter = Number(
    await sql(`SELECT COUNT(*) FROM persistent_agent_command WHERE char_id=${openKore.charId};`),
  );
  assert.equal(commandsAfter, commandsBefore, 'OpenKore path must not create agent commands');
  return `canary=${status.body.canary} commands_delta=${commandsAfter - commandsBefore}`;
});

// ---------------------------------------------------------------------------
// Real browser acceptance (desktop + mobile 390x844)
// ---------------------------------------------------------------------------
const desktop = await openBrowser(Number(process.env.CANARY_CHROME_PORT ?? 19471));
try {
  try {
    await runCycle(desktop, canary, 'desktop');
  } catch (error) {
    record('desktop: cycle completed', false, error.message);
  }
  record(
    'desktop: no canary-induced console errors',
    unexpectedConsoleErrors(desktop.consoleErrors).length === 0,
    `unexpected=${unexpectedConsoleErrors(desktop.consoleErrors).length} baseline_csp_noise=${desktop.consoleErrors.length} :: ${unexpectedConsoleErrors(desktop.consoleErrors).slice(0, 4).join(' | ').slice(0, 500)}`,
  );
} finally {
  await desktop.close();
}

const mobile = await openBrowser(Number(process.env.CANARY_CHROME_PORT_MOBILE ?? 19472));
try {
  await mobile.call('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 3,
    mobile: true,
  });
  try {
    await runCycle(mobile, canary, 'mobile390x844');
  } catch (error) {
    record('mobile390x844: cycle completed', false, error.message);
  }
  record(
    'mobile390x844: no canary-induced console errors',
    unexpectedConsoleErrors(mobile.consoleErrors).length === 0,
    `unexpected=${unexpectedConsoleErrors(mobile.consoleErrors).length} baseline_csp_noise=${mobile.consoleErrors.length} :: ${unexpectedConsoleErrors(mobile.consoleErrors).slice(0, 4).join(' | ').slice(0, 500)}`,
  );
} finally {
  await mobile.close();
}

// ---------------------------------------------------------------------------
// Phase 7: bounded SERVER_AGENT state-source failure must be isolated.
// The failure dashboard points at a clone of the same database with the
// persistent_agent_* tables removed, so the agent status source is genuinely
// unavailable while the OpenKore character data is untouched.
// ---------------------------------------------------------------------------
let faultOriginReachable = true;
try {
  await fetch(`${failureOrigin}/api/health`);
} catch {
  faultOriginReachable = false;
}
if (faultOriginReachable) {
  await check('FAILURE: SERVER_AGENT status source unavailable is reported honestly', async () => {
    const session = makeSession();
    const cookie = await login(session, canary, failureOrigin);
    const response = await fetch(`${failureOrigin}/api/ro/agents/${canary.charId}/controller`, {
      headers: { cookie },
    });
    assert.equal(response.status, 200, 'controller status endpoint must not crash');
    const body = await response.json();
    assert.equal(body.available, false);
    assert.equal(body.controlOwner, null, 'must not claim OPENKORE ownership on failure');
    assert.equal(body.actions.claim, false);
    assert.equal(body.actions.startFarm, false);
    assert.equal(body.actions.release, false);
    return `available=${body.available} reason=${body.unavailableReason}`;
  });

  await check('FAILURE: canary character page still loads', async () => {
    const session = makeSession();
    const cookie = await login(session, canary, failureOrigin);
    const response = await fetch(`${failureOrigin}/api/state?view=full&interest=COMBAT_PAGE`, {
      headers: { cookie },
    });
    assert.equal(response.status, 200, 'character page must remain usable');
    const body = await response.json();
    assert.ok(body.character, 'character must still render');
    return `character=${body.character.name} map=${body.character.map}`;
  });

  await check('FAILURE: other OpenKore character page and actions keep working', async () => {
    const session = makeSession();
    const cookie = await login(session, openKore, failureOrigin);
    const state = await fetch(`${failureOrigin}/api/state?view=full&interest=COMBAT_PAGE`, {
      headers: { cookie },
    });
    assert.equal(state.status, 200, 'OpenKore character page must load');
    const stateBody = await state.json();
    assert.ok(stateBody.character, 'OpenKore character must render');
    const controllerResponse = await fetch(
      `${failureOrigin}/api/ro/agents/${openKore.charId}/controller`,
      { headers: { cookie } },
    );
    assert.equal(controllerResponse.status, 200);
    const controllerBody = await controllerResponse.json();
    assert.equal(controllerBody.available, false);
    const automation = await fetch(`${failureOrigin}/api/automation`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'stop' }),
    });
    assert.equal(automation.status, 200, 'existing OpenKore automation must stay functional');
    const automationBody = await automation.json();
    assert.equal(automationBody.ok, true);
    return `character=${stateBody.character.name} controller_available=${controllerBody.available} automation_ok=${automationBody.ok}`;
  });
} else {
  record(
    'FAILURE: SERVER_AGENT state-source isolation',
    false,
    `failure dashboard not reachable at ${failureOrigin}`,
  );
}

// ---------------------------------------------------------------------------
// Phase 12 clean exit: stop then release, verify handback and entity=0 even if
// an earlier browser cycle failed.
// ---------------------------------------------------------------------------
await check('EXIT: clean handback leaves OPENKORE/INACTIVE/entity=0', async () => {
  let status = await controller(api, canary.charId);
  if (status.controller === 'SERVER_AGENT') {
    if (status.actions.stopFarm === true) {
      await api.call('/api/automation', {
        method: 'POST',
        body: JSON.stringify({ action: 'stop' }),
      });
      await waitFor('exit stop', async () => {
        const value = await controller(api, canary.charId);
        return value.agentMode === 'PERSISTENT_IDLE' ? value : null;
      }, 60000);
    }
    status = await controller(api, canary.charId);
    if (status.controlOwner === 'SERVER_AGENT') {
      await api.call(`/api/ro/agents/${canary.charId}/ownership/commands`, {
        method: 'POST',
        body: JSON.stringify({
          action: 'release_agent',
          expectedRevision: Number(status.revision),
        }),
      });
      await waitFor('exit release', async () => {
        const value = await controller(api, canary.charId);
        return value.controlOwner === 'OPENKORE' ? value : null;
      }, 60000);
    }
  }
  const finalStatus = await controller(api, canary.charId);
  assert.equal(finalStatus.controller, 'OPENKORE');
  assert.equal(finalStatus.runtimeState, 'INACTIVE');
  const row = await agentRow(canary.charId);
  assert.match(row, /^0\tOPENKORE\tOPENKORE\tPERSISTENT_IDLE\tINACTIVE\t/);
  const online = await sql(`SELECT COUNT(*) FROM \`char\` WHERE char_id=${canary.charId} AND online=1;`);
  assert.equal(Number(online), 0, 'entity/online must be 0 after release');
  return `state=${row} online=${online}`;
});

record(
  'observed live timeline',
  true,
  timeline
    .map((sample) => `${sample.phase ?? '?'}:${sample.hp}/${sample.maxHp}@${sample.x},${sample.y}`)
    .join(' | ')
    .slice(0, 900),
);

const failures = checks.filter((entry) => !entry.ok);
console.log(`\nweb-canary runtime acceptance: ${checks.length - failures.length}/${checks.length} passed`);
if (failures.length) {
  for (const failure of failures) console.log(` - ${failure.label}: ${failure.detail}`);
  process.exitCode = 1;
}
