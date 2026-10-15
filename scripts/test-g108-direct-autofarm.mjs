// G8L-108 new character -> South Gate -> direct Auto Farm. Component tests: the real
// createCharacter / onboarding guards / reconciler wiring are extracted from dashboard.mjs and
// run with injected SQL and controller doubles. No Dashboard, Native or DB is started.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { newCharacterSql, directAutoFarmDecision, createDirectAutoFarm, SOUTH_GATE_SPAWN, SOUTH_GATE_SAVE_POINT,
  DIRECT_FARM_GRANT, DIRECT_FARM_DONE_GRANT, STARTER_ITEMS } from '../ops/ro-stack/persistent-agent/south-gate-spawn.mjs';
const source = await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
const between = (a, b) => { const i = source.indexOf(a), j = source.indexOf(b, i + a.length); assert.ok(i >= 0 && j > i, a); return source.slice(i, j); };
let checks = 0; const t = async (name, fn) => { await fn(); checks++; console.log('PASS', name); };
const escapeSql = v => String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

await t('new character SQL: Native random South Gate spawn, Hub save point, no first-job target, one direct-farm marker', () => {
  const sql = newCharacterSql({ accountId: 9, name: "Ab'c", hair: 99, hairColor: -1, sex: 'F', now: 5, escape: escapeSql }).join('\n');
  assert.match(sql, /'prt_fild08',0,0,'g8l_hub',19,16,'F',8888\)/);
  assert.match(sql, /'Ab\\'c'/); assert.match(sql, /,42,0,'prt_fild08'/);
  assert.doesNotMatch(sql, /terminal_target_job|terminal_onboarding|iz_int|quest/i);
  assert.equal(sql.match(new RegExp(DIRECT_FARM_GRANT + "'", 'g')).length, 1);
  for (const [item, amount, equip] of STARTER_ITEMS) assert.match(sql, new RegExp(`SELECT char_id,${item},${amount},${equip},1 `));
});

await t('real createCharacter ignores the creation-time first-job target and writes only the generated batch', async () => {
  const writes = [];
  const create = runInNewContext(between('const renewalStartStatusPoints = 48;', '\n// Fresh-Web-character SERVER_AGENT bootstrap') + '\ncreateCharacter', {
    characterPattern: /^[\w\u4e00-\u9fff]{2,24}$/u, escapeSql, newCharacterSql, Date, Buffer,
    HttpError: class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } },
    sql: async q => { writes.push(q); return q.startsWith('SELECT') ? '' : ''; },
  });
  assert.equal(create.length, 5, 'createCharacter takes no first-job target');
  assert.equal(await create({ accountId: 9 }, 'Hero', 1, 0, 'M'), true);
  assert.equal(await create({ accountId: 9 }, 'Hero2', 1, 0, 'M', 'thief'), true);
  const all = writes.join('\n');
  assert.match(all, /'prt_fild08',0,0,'g8l_hub',19,16/); assert.doesNotMatch(all, /terminal_target_job|iz_int/);
  assert.match(all, /,40,40,11,11,48,0,/, 'Renewal start_status_points 48');
  await assert.rejects(create({ accountId: 9, characterId: 1 }, 'Hero', 1, 0, 'M'), /已有角色/);
  const handler = between("if (url.pathname === '/api/characters' && request.method === 'POST') {", "if (url.pathname === '/api/job-target'");
  assert.doesNotMatch(handler, /targetJob/);
});

await t('/api/characters no longer starts onboarding; it reports RETIRED and pending direct farm', () => {
  const handler = between("if (url.pathname === '/api/characters' && request.method === 'POST') {", "if (url.pathname === '/api/job-target'");
  assert.doesNotMatch(handler, /queueOnboardingAdvance|start_quest|AUTO_QUEST/);
  assert.match(handler, /serverAgentOnboarding = 'RETIRED'/); assert.match(handler, /directAutoFarm = 'PENDING_SERVER_AGENT'/);
  assert.match(handler, /bootstrapServerAgentOwnership\(/);
});

await t('onboarding advance/graduate refuse every character, including historical first-job targets', async () => {
  const retired = between('async function noviceOnboardingRetired(', '\n// G8L-108 direct Auto Farm');
  for (const fn of ['queueOnboardingAdvance', 'queueOnboardingGraduate']) {
    const body = between(`async function ${fn}(account) {`, 'const [character, progress');
    const commands = [];
    const run = value => runInNewContext(retired + '\n' + body + '\n  return "LEGACY_PATH"; }\n' + fn, {
      HttpError: class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } },
      sql: async () => value,
      queueOwnershipCommand: async c => commands.push(c),
    });
    await assert.rejects(run('')({ accountId: 3, characterId: 7 }), /onboarding_retired/);
    await assert.rejects(run('thief')({ accountId: 3, characterId: 7 }), /onboarding_retired/);
    assert.equal(commands.length, 0);
  }
  assert.match(source, /complete: retired \|\| quests\.every/);
});

await t('historical first-job intent is ignored: job-target, onboarding resume/reconcile and academy route are retired', () => {
  const target = between("if (url.pathname === '/api/job-target' && request.method === 'POST') {", 'const body = await requestBody(request);');
  assert.match(target, /json\(response, 409, \{ error: 'first_job_intent_retired' \}\)/);
  const resume = between("url.pathname === '/api/onboarding/resume' &&", 'const body = await requestBody(request);');
  assert.match(resume, /noviceOnboardingRetired\(.*\)\) throw new HttpError\(409, 'onboarding_retired'\)/);
  const reconcile = between('async function reconcileNoviceOnboarding() {', 'let rows;');
  assert.match(reconcile, /if \(await noviceOnboardingRetired\(0\)\) return;/);
  const jobAction = between('async function queueJobChangeAction(account, input) {', '\nasync function ');
  assert.match(jobAction, /action === 'route' \|\| action === 'talk'\) throw new HttpError\(409, 'first_job_route_retired'\)/);
  assert.doesNotMatch(jobAction, /account\.targetJob|只能進行創角時選定的職業訓練/);
  // No current writer of the historical first-job intent remains anywhere in the Dashboard.
  assert.doesNotMatch(source, /function saveFirstJobTarget|INSERT INTO char_reg_str[^;]*terminal_target_job/);
  assert.doesNotMatch(target + between("if (url.pathname === '/api/job-target' && request.method === 'POST') {", "url.pathname === '/api/quest-runtime/career-target'"), /requestBody|saveFirstJobTarget/);
});

const ctl = (mode, map = 'prt_fild08', o = {}) => ({ available: true, controller: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
  agentEnabled: true, agentMode: mode, liveStatus: { fresh: true, resident: true, map }, ...o });
await t('direct farm decision: waits for claim and residency, starts only idle on the South Gate field', () => {
  assert.equal(directAutoFarmDecision(null), 'WAIT_SERVER_AGENT');
  assert.equal(directAutoFarmDecision(ctl('PERSISTENT_IDLE', 'prt_fild08', { controller: 'OPENKORE', ownershipState: 'OPENKORE', agentEnabled: false })), 'WAIT_SERVER_AGENT');
  assert.equal(directAutoFarmDecision(ctl('PERSISTENT_IDLE', 'prt_fild08', { liveStatus: { fresh: false } })), 'WAIT_RESIDENT');
  assert.equal(directAutoFarmDecision(ctl('PERSISTENT_IDLE')), 'START');
  assert.equal(directAutoFarmDecision(ctl('AUTO_FARM')), 'DONE_FARMING');
  assert.equal(directAutoFarmDecision(ctl('SERVICE_INTERACTION', 'g8l_hub')), 'DONE_PLAYER_CONTROL');
  assert.equal(directAutoFarmDecision(ctl('AUTO_QUEST')), 'DONE_PLAYER_CONTROL');
  assert.equal(directAutoFarmDecision(ctl('PERSISTENT_IDLE', 'prontera')), 'DONE_PLAYER_MOVED');
});

// A small world: claim lands, the existing activation is queued once, Native confirms AUTO_FARM.
function world() {
  const w = { clock: 0, mode: 'PERSISTENT_IDLE', claimed: false, starts: [], done: [], pendingStart: false, map: 'prt_fild08' };
  w.options = {
    now: () => w.clock,
    listPending: async () => w.done.length ? [] : [{ charId: 7, accountId: 3 }],
    readController: async () => w.claimed ? ctl(w.mode, w.map) : ctl('PERSISTENT_IDLE', w.map, { controller: 'OPENKORE', ownershipState: 'OPENKORE', agentEnabled: false }),
    // Mirrors queuePlayerWorldMapTeleport: an in-flight relocation is refused, never duplicated.
    startFarm: async () => { if (w.pendingStart) throw new Error('farm_relocation_in_progress'); w.pendingStart = true; w.starts.push('start_farm'); },
    markDone: async (_a, decision) => { w.done.push(decision); },
  };
  return w;
}
await t('brand-new character: no start before claim, exactly one activation, done once Auto Farm is confirmed', async () => {
  const w = world(); const reconcile = createDirectAutoFarm(w.options);
  await reconcile(); assert.equal(w.starts.length, 0);
  w.claimed = true;
  for (let i = 0; i < 20; i++) { await reconcile(); w.clock += 1000; }
  assert.equal(w.starts.length, 1);
  w.mode = 'AUTO_FARM'; await reconcile();
  assert.deepEqual(w.done, ['DONE_FARMING']);
  await reconcile(); assert.deepEqual(w.done, ['DONE_FARMING']); assert.equal(w.starts.length, 1);
});
await t('refresh / reconnect / Dashboard restart never add a second activation', async () => {
  const w = world(); w.claimed = true;
  const first = createDirectAutoFarm(w.options); await first();
  const restarted = createDirectAutoFarm(w.options);
  await Promise.all([first(), restarted(), restarted()]); w.clock += 10_000; await restarted();
  assert.equal(w.starts.length, 1);
});
await t('player takes control first (World Tree service or another map): direct farm stands down', async () => {
  for (const [mode, map, expect] of [['SERVICE_INTERACTION', 'g8l_hub', 'DONE_PLAYER_CONTROL'], ['PERSISTENT_IDLE', 'prontera', 'DONE_PLAYER_MOVED']]) {
    const w = world(); w.claimed = true; w.mode = mode; w.map = map;
    await createDirectAutoFarm(w.options)(); assert.deepEqual(w.done, [expect]); assert.equal(w.starts.length, 0);
  }
});
await t('activation failures are bounded and retried at a fixed pace', async () => {
  const w = world(); w.claimed = true; let calls = 0;
  w.options.startFarm = async () => { calls++; throw new Error('WORLD_MAP_BUSY'); };
  const reconcile = createDirectAutoFarm({ ...w.options, maxAttempts: 3, retryMs: 5000 });
  for (let i = 0; i < 40; i++) { await reconcile(); w.clock += 1000; }
  assert.equal(calls, 3);
});
await t('Dashboard reconciler reuses the canonical controller read and world-map farm activation', () => {
  const block = between('const reconcileDirectAutoFarm = createDirectAutoFarm({', '\n});');
  assert.match(block, /readCharacterControllerStatus\(/); assert.match(block, /queuePlayerWorldMapTeleport\(account, controller, SOUTH_GATE_FARM_MAP, 'farm'/);
  assert.match(block, /recovering: prior\?\.targetMap === SOUTH_GATE_FARM_MAP/);
  assert.match(block, new RegExp(DIRECT_FARM_DONE_GRANT.replace(/[$]/g, '\\$') ? 'DIRECT_FARM_DONE_GRANT' : ''));
  assert.doesNotMatch(block, /start_quest|AUTO_QUEST|start_farm'/);
  assert.match(source, /reconcileDirectAutoFarm\(\)\.catch/);
  assert.deepEqual([SOUTH_GATE_SPAWN.map, SOUTH_GATE_SAVE_POINT.map], ['prt_fild08', 'g8l_hub']);
});
console.log(`G108_DIRECT_AUTOFARM PASS checks=${checks}`);
