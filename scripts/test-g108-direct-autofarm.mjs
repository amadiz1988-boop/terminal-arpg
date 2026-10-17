// G8L-108 new character -> South Gate -> direct Auto Farm. Component tests: the real
// createCharacter / onboarding guards / reconciler wiring are extracted from dashboard.mjs and
// run with injected SQL and controller doubles. No Dashboard, Native or DB is started.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { newCharacterSql, SOUTH_GATE_SPAWN, SOUTH_GATE_SAVE_POINT,
  DIRECT_FARM_GRANT, STARTER_ITEMS } from '../ops/ro-stack/persistent-agent/south-gate-spawn.mjs';
import { reservedNameHit, RESERVED_NAME_MESSAGE } from '../ops/ro-stack/reserved-name-guard.mjs';
const source = (await readFile(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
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
    characterPattern: /^[\w\u4e00-\u9fff]{2,24}$/u, escapeSql, newCharacterSql, Date, Buffer, reservedNameHit, RESERVED_NAME_MESSAGE,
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
  // G8L-211: the handler refreshes the session identity from the stored character, which still carries the
  // historical targetJob column. That one DB-to-session copy is the only allowed mention; nothing from the request body.
  assert.deepEqual(handler.match(/targetJob[^,;\n]*/g), ['targetJob: character?.targetJob ?? null']);
  assert.doesNotMatch(handler, /body\??\.targetJob|targetJob\s*[:=]\s*body/);
});

await t('/api/characters no longer starts onboarding; it reports RETIRED and pending direct farm', () => {
  const handler = between("if (url.pathname === '/api/characters' && request.method === 'POST') {", "if (url.pathname === '/api/job-target'");
  assert.doesNotMatch(handler, /queueOnboardingAdvance|start_quest|AUTO_QUEST/);
  assert.match(handler, /serverAgentOnboarding = 'RETIRED'/); assert.match(handler, /directAutoFarm = 'PENDING_SERVER_AGENT'/);
  assert.match(handler, /bootstrapServerAgentOwnership\(/);
});

await t('onboarding advance/graduate refuse every character, including historical first-job targets', async () => {
  const retired = between('async function noviceOnboardingRetired(', '\n}\n') + '\n}';
  for (const fn of ['queueOnboardingAdvance', 'queueOnboardingGraduate']) {
    const body = between(`async function ${fn}(account) {`, '\n}\n') + '\n}';
    const commands = [];
    const run = value => runInNewContext(retired + '\n' + body + '\n' + fn, {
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
  assert.doesNotMatch(source, /function reconcileNoviceOnboarding\(/);
  const jobAction = between('async function queueJobChangeAction(account, input) {', '\nasync function ');
  assert.match(jobAction, /action === 'route' \|\| action === 'talk'\) throw new HttpError\(409, 'first_job_route_retired'\)/);
  assert.doesNotMatch(jobAction, /account\.targetJob|只能進行創角時選定的職業訓練/);
  // No current writer of the historical first-job intent remains anywhere in the Dashboard.
  assert.doesNotMatch(source, /function saveFirstJobTarget|INSERT INTO char_reg_str[^;]*terminal_target_job/);
  assert.doesNotMatch(target + between("if (url.pathname === '/api/job-target' && request.method === 'POST') {", "url.pathname === '/api/quest-runtime/career-target'"), /requestBody|saveFirstJobTarget/);
});

await t('r14e5: direct-farm Web reconciler and decision helper are removed; spawn/grant contract remains', async () => {
  const module = await import('../ops/ro-stack/persistent-agent/south-gate-spawn.mjs');
  assert.equal(module.createDirectAutoFarm, undefined);
  assert.equal(module.directAutoFarmDecision, undefined);
  assert.doesNotMatch(source, /createDirectAutoFarm|reconcileDirectAutoFarm|SOUTH_GATE_FARM_MAP/);
  assert.deepEqual([SOUTH_GATE_SPAWN.map, SOUTH_GATE_SAVE_POINT.map], ['prt_fild08', 'g8l_hub']);
});
console.log(`G108_DIRECT_AUTOFARM PASS checks=${checks}`);
