// Life Director V1 deterministic tests. No database, network or runtime.
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, Outcome, chooseHuntTarget, decide, initialState } from '../ops/life-director/policy.mjs';
import { DEFAULT_LIMITS, composeReply, planReply, sanitizeReply, wantsReply } from '../ops/life-director/dialogue.mjs';
import { commandInsertSql, decisionInsertSql, diaryInsertSql, escapeSql, inboxReadSql, stateCasUpdateSql, thoughtInsertSql, thoughtPruneSql } from '../ops/life-director/store.mjs';
import { FORBIDDEN_WORDS, nextVoiceState, serviceRequestLine, travelRequestLine, voiceLines } from '../ops/life-director/voice.mjs';
import { runTick } from '../ops/life-director/worker.mjs';
import { GENESIS_VERSION, TRAITS, generateGenesis, personaStyle, personalizeConfig } from '../ops/life-director/genesis.mjs';
import { createDeepSeekProvider } from '../ops/life-director/providers/deepseek.mjs';
import { homeRouteCosts, huntOptionsFromCatalog, selectHuntMap } from '../ops/life-director/hunt-map.mjs';
import { scoreMap } from '../ops/life-director/experience.mjs';
import { checkAction } from '../ops/life-director/permissions.mjs';
import { MOOD_DEFS, effectiveTemperament, initialMood, moodEffects, moodWords, reconcileMood } from '../ops/life-director/mood.mjs';
import { motiveConfig, reflectDay, ruleDayPlan } from '../ops/life-director/day-plan.mjs';
import { buildDayFacts } from '../ops/life-director/day-facts.mjs';

let passes = 0;
async function check(name, fn) {
  try { await fn(); passes += 1; console.log(`PASS ${name}`); }
  catch (error) { console.log(`FAIL ${name}`); throw error; }
}

const MIN = 60_000;
const PROFILE = Object.freeze({
  huntMap: 'prt_fild08', huntAnchor: { x: 180, y: 360 }, farmRules: { lootEnabled: true, survivalEnabled: true },
  town: { map: 'prontera', x: 156, y: 191 }, emotionIds: [1, 2, 3], persona: '個性開朗。',
});

// Fake PA + rAthena following the Native rules that matter to the Director:
// authority fence, authority epoch, expected revision CAS, one step per command.
const NEUTRAL = Object.freeze({ charId: 900001, generatorVersion: 'test', genesisSeed: 'test',
  temperament: { sociability: 0.5, risk: 0.5, diligence: 0.5, curiosity: 0.5, sensitivity: 0.5 } });

function makeWorld({ authority = 'WORLD_OWNED', epoch = 1, discord = false, genesis = NEUTRAL } = {}) {
  const world = {
    authority: { value: authority, epoch }, discord,
    ch: { map: 'prontera', agentMode: 'PERSISTENT_IDLE', revision: 10, resident: true, ageMs: 400, reflexActive: false },
    commands: new Map(), ledger: [], nextEvent: 1, inbox: [],
    states: new Map(), decisions: [], usage: { calls: [] }, enabled: true, idSeq: 0, casFailOnce: false,
  };
  world.event = (type, facts = {}) => world.ledger.push({ eventId: world.nextEvent++, type, facts });
  world.execute = () => {
    for (const [id, c] of world.commands) {
      if (c.status !== 'QUEUED') continue;
      const reject = (reason) => { c.status = 'REJECTED'; c.reason = reason; };
      if (c.issuer !== 'LIFE_DIRECTOR' || !['WORLD_OWNED', 'AUTONOMOUS'].includes(world.authority.value)) { reject('AUTHORITY_MISMATCH'); continue; }
      if (c.authorityEpoch !== world.authority.epoch) { reject('STALE_AUTHORITY_EPOCH'); continue; }
      if (c.expectedRevision !== world.ch.revision) { reject('stale_revision'); continue; }
      if (c.action === 'world_map_teleport') { world.ch.map = c.payload.targetMap; world.event('MAP_CHANGED'); }
      if (c.action === 'start_farm') { world.ch.agentMode = 'AUTO_FARM'; world.event('FARM_SESSION_STARTED'); }
      if (c.action === 'stop_farm') { world.ch.agentMode = 'PERSISTENT_IDLE'; world.event('FARM_SESSION_STOPPED', { reason: 'STOP_COMMAND' }); }
      world.ch.revision += 1;
      c.status = 'CONFIRMED';
      void id;
    }
  };
  world.io = {
    enabled: async () => world.enabled,
    listResidents: async () => [{ charId: 900001, accountId: 800001, name: 'Resident01', authority: 'WORLD_OWNED', authorityEpoch: epoch, profile: PROFILE, genesis }],
    loadState: async (charId) => { const s = world.states.get(charId); return s ? { ...structuredClone(s.state), revision: s.revision } : null; },
    saveState: async (state, expected) => {
      if (world.casFailOnce) { world.casFailOnce = false; return false; }
      const cur = world.states.get(state.charId);
      if ((cur?.revision ?? null) !== expected) return false;
      world.states.set(state.charId, { state: structuredClone(state), revision: (cur?.revision ?? 0) + 1 });
      return true;
    },
    loadObservation: async (state, now) => ({
      now, authority: { ...world.authority }, discordLinked: world.discord,
      live: { ...world.ch },
      pendingCommand: state.pendingCommand?.commandId ? { ...world.commands.get(state.pendingCommand.commandId) } : null,
      events: world.ledger.filter((e) => e.eventId > state.ledgerCursor),
      facts: ['今天在 prt_fild08 打了 12 隻怪'],
    }),
    loadInbox: async (charId, after) => world.inbox.filter((m) => m.inboxId > after),
    newCommandId: () => `ld-${++world.idSeq}`,
    enqueueCommand: async (c) => { world.commands.set(c.commandId, { ...c, status: 'QUEUED' }); },
    recordDecision: async (entry) => { world.decisions.push(entry); },
    loadUsage: async () => world.usage,
    saveUsage: async (u) => { world.usage = u; },
  };
  return world;
}

async function step(world, now, opts = {}) {
  const out = await runTick({ io: world.io, now, ...opts });
  world.execute();
  return out.decisions?.[0] ?? out;
}

await check('new resident travels to its hunt map with a fenced command', async () => {
  const w = makeWorld();
  const d = await step(w, 0);
  assert.equal(d.outcome, 'ISSUE');
  assert.equal(d.commandAction, 'world_map_teleport');
  const c = w.commands.get(d.commandId);
  assert.equal(c.issuer, 'LIFE_DIRECTOR');
  assert.equal(c.authorityEpoch, 1);
  assert.deepEqual(c.payload, { targetMap: 'prt_fild08', kind: 'farm', anchorX: 180, anchorY: 360 });
  assert.ok(d.reasons.includes('INITIAL_GOAL') && d.reasons.includes('CHOSEN:HUNT'));
});

await check('full day: travel, farm, continuity, supply reflex, social break, resume hunt', async () => {
  const w = makeWorld();
  let t = 0;
  await step(w, t);                                   // travel
  let d = await step(w, (t += 1000));                 // confirmed -> start_farm
  assert.equal(d.commandAction, 'start_farm');
  assert.equal(w.commands.get(d.commandId).payload.targetMap, 'prt_fild08');
  assert.equal(w.commands.get(d.commandId).payload.lootEnabled, true);
  d = await step(w, (t += 1000));
  assert.equal(d.outcome, 'CONTINUE');
  assert.equal(w.ch.agentMode, 'AUTO_FARM');
  d = await step(w, (t += 30 * MIN));                 // heartbeat, dwell long, social not due
  assert.equal(d.outcome, 'CONTINUE');
  assert.ok(d.reasons.includes('CONTINUITY_DEFAULT'));
  w.ch.reflexActive = true;                           // PA supply trip
  d = await step(w, (t += MIN));
  assert.equal(d.outcome, 'OBSERVE');
  assert.equal(d.commandId, null);
  w.ch.reflexActive = false;
  d = await step(w, (t += 60 * MIN));                 // hunted > 90 min
  assert.equal(d.commandAction, 'stop_farm');
  assert.equal(d.goal, 'SOCIAL_BREAK');
  assert.ok(d.reasons.includes('SOCIAL_BREAK_DUE'));
  d = await step(w, (t += 1000));
  assert.equal(d.commandAction, 'world_map_teleport');
  assert.equal(w.commands.get(d.commandId).payload.kind, 'town');
  d = await step(w, (t += 1000));
  assert.equal(d.commandAction, 'start_navigation');
  d = await step(w, (t += 1000));
  assert.equal(d.commandAction, 'social_emotion');
  d = await step(w, (t += 1000));
  assert.equal(d.outcome, 'CONTINUE');
  d = await step(w, (t += 10 * MIN));                 // break over -> parent HUNT
  assert.ok(d.reasons.includes('SOCIAL_BREAK_COMPLETE') && d.reasons.includes('RESUME_PARENT_GOAL'));
  assert.equal(d.goal, 'HUNT');
  assert.equal(d.commandAction, 'world_map_teleport');
  d = await step(w, (t += 1000));
  assert.equal(d.commandAction, 'start_farm');
});

await check('queued command blocks the next decision', async () => {
  const w = makeWorld();
  await runTick({ io: w.io, now: 0 });                // not executed
  const d = (await runTick({ io: w.io, now: 1000 })).decisions[0];
  assert.equal(d.outcome, 'WAIT');
  assert.ok(d.reasons.includes('COMMAND_PENDING'));
  assert.equal(w.commands.size, 1);
});

await check('stale or missing live state never produces a command', async () => {
  const w = makeWorld();
  w.ch.ageMs = 20_000;
  let d = await step(w, 0);
  assert.equal(d.outcome, 'WAIT');
  assert.ok(d.reasons.includes('LIVE_STALE'));
  w.ch.ageMs = 100; w.ch.resident = false;
  d = await step(w, 1000);
  assert.ok(d.reasons.includes('NOT_RESIDENT'));
  assert.equal(w.commands.size, 0);
});

await check('GOAL_BLOCKED puts HUNT on cooldown and picks another goal', async () => {
  const w = makeWorld();
  await step(w, 0); await step(w, 1000); await step(w, 2000);
  w.ch.agentMode = 'PERSISTENT_IDLE';
  w.event('GOAL_BLOCKED', { intent: 'AUTO_FARM', reason: 'SUPPLY_RETURN_FUNDS_BLOCKED' });
  const d = await step(w, 3000);
  assert.ok(d.reasons.includes('GOAL_BLOCKED:SUPPLY_RETURN_FUNDS_BLOCKED'));
  assert.notEqual(d.goal, 'HUNT');
  const s = w.states.get(900001).state;
  assert.ok(s.cooldowns.HUNT > 3000);
});

await check('Player control or missing Discord stands the Director down', async () => {
  let w = makeWorld({ authority: 'PLAYER_DIRECTED' });
  let d = await step(w, 0);
  assert.equal(d.outcome, 'STAND_DOWN');
  assert.ok(d.reasons.includes('AUTHORITY_NOT_OWNED'));
  w = makeWorld({ authority: 'AUTONOMOUS', discord: false });
  d = await step(w, 0);
  assert.ok(d.reasons.includes('DISCORD_IDENTITY_REQUIRED'));
  w = makeWorld({ authority: 'AUTONOMOUS', discord: true });
  d = await step(w, 0);
  assert.equal(d.outcome, 'ISSUE');
  assert.equal(w.commands.size, 1);
});

await check('authority epoch change drops the pending command and uses the new epoch', async () => {
  const w = makeWorld();
  await runTick({ io: w.io, now: 0 });                // queued under epoch 1
  w.authority.epoch = 2;                              // player took control and gave it back
  w.execute();                                        // Native rejects the old command
  const d = await step(w, 1000);
  assert.ok(d.reasons.includes('AUTHORITY_EPOCH_CHANGED'));
  assert.equal(w.commands.get(d.commandId).authorityEpoch, 2);
});

await check('rejected command cools the goal down', async () => {
  const w = makeWorld();
  await runTick({ io: w.io, now: 0 });
  w.ch.revision += 5;                                 // someone else moved the revision
  w.execute();
  const d = await step(w, 1000);
  assert.ok(d.reasons.some((r) => r === 'COMMAND_REJECTED:stale_revision'));
  assert.ok(w.states.get(900001).state.cooldowns.HUNT > 1000);
});

await check('minimum dwell and hysteresis keep the current activity', () => {
  const s = initialState({ charId: 1, accountId: 1, authority: 'WORLD_OWNED', authorityEpoch: 1, profile: PROFILE });
  s.goalStack = [{ goal: 'HUNT', startedAt: 0, parent: null, step: 'FARM' }];
  const obs = { now: 95 * MIN, authority: { value: 'WORLD_OWNED', epoch: 1 }, live: { resident: true, ageMs: 1, agentMode: 'AUTO_FARM', map: 'prt_fild08', revision: 1 }, events: [] };
  const short = decide(s, { ...obs, now: 5 * MIN }, { ...DEFAULT_CONFIG, socialBreakAfterMs: 1 });
  assert.ok(short.reasons.includes('MIN_DWELL_NOT_REACHED'));
  const flat = decide(s, { ...obs, now: 30 * MIN });
  assert.ok(flat.reasons.includes('HYSTERESIS_NOT_EXCEEDED'));
  assert.equal(flat.outcome, Outcome.CONTINUE);
});

await check('QUEST is never chosen before its executor is accepted', () => {
  const s = initialState({ charId: 1, accountId: 1, authority: 'WORLD_OWNED', authorityEpoch: 1, profile: {} });
  const d = decide(s, { now: 0, authority: { value: 'WORLD_OWNED', epoch: 1 }, live: { resident: true, ageMs: 1, agentMode: 'PERSISTENT_IDLE', map: 'prontera', revision: 1 }, events: [] });
  assert.equal(d.nextState.goalStack[0].goal, 'IDLE');
});

await check('a farm that keeps dropping exhausts the retry budget', async () => {
  const w = makeWorld();
  let t = 0;
  await step(w, t); await step(w, (t += 1000));
  let last;
  for (let i = 0; i < 6; i += 1) {
    w.ch.agentMode = 'PERSISTENT_IDLE';               // dropped without GOAL_BLOCKED
    last = await step(w, (t += 1000));
    if (last.reasons.includes('RETRY_BUDGET_EXHAUSTED')) break;
  }
  assert.ok(last.reasons.includes('RETRY_BUDGET_EXHAUSTED'));
  assert.ok(w.states.get(900001).state.cooldowns.HUNT > t);
});

await check('kill switch writes nothing', async () => {
  const w = makeWorld();
  w.enabled = false;
  const out = await runTick({ io: w.io, now: 0 });
  assert.equal(out.stopped, true);
  assert.equal(w.commands.size, 0);
  assert.equal(w.decisions.length, 0);
});

await check('CAS conflict records the decision and enqueues nothing', async () => {
  const w = makeWorld();
  w.casFailOnce = true;
  const d = await step(w, 0);
  assert.equal(d.outcome, 'CAS_CONFLICT');
  assert.equal(w.commands.size, 0);
});

await check('whisper gets one LLM reply through social_private, then waits for confirmation', async () => {
  const w = makeWorld();
  await step(w, 0); await step(w, 1000); await step(w, 2000);  // farming
  w.inbox.push({ inboxId: 1, kind: 'WHISPER', senderName: 'Alice', senderCharId: 5, text: '你好，這裡怪多嗎？' });
  const provider = async (prompt) => { assert.ok(prompt.system.includes('只能提到下列已發生的事實')); return '還不錯，剛打了十幾隻！'; };
  const d = (await runTick({ io: w.io, now: 3000, provider })).decisions[0];
  assert.equal(d.outcome, 'REPLY');
  assert.equal(d.replySource, 'LLM');
  const c = w.commands.get(d.commandId);
  assert.deepEqual(c.payload, { target: 'Alice', message: '還不錯，剛打了十幾隻！' });
  assert.equal(c.issuer, 'LIFE_DIRECTOR');
  const next = (await runTick({ io: w.io, now: 4000, provider })).decisions[0];
  assert.ok(next.reasons.includes('COMMAND_PENDING'));
  assert.equal(w.usage.calls.length, 1);
});

await check('LLM caps, timeouts and unsafe output fall back to templates', async () => {
  const usage = { calls: Array.from({ length: 20 }, (_, i) => ({ at: 1000 + i, residentId: 7, sender: 'x' })) };
  const msg = { kind: 'WHISPER', senderName: 'Bob', senderCharId: 2, text: '哈囉' };
  assert.equal(planReply({ message: msg, residentName: 'R', residentId: 7, usage, now: 2000 }).reason, 'RESIDENT_HOURLY_CAP');
  assert.equal(planReply({ message: msg, residentName: 'R', residentId: 8, usage: { calls: [] }, now: 2000, lastReplyAt: { Bob: 1500 } }).reason, 'PAIR_COOLDOWN');
  const slow = () => new Promise((resolve) => setTimeout(() => resolve('late'), 50));
  const timed = await composeReply({ plan: { mode: 'LLM' }, provider: slow, persona: { name: 'R' }, facts: [], message: msg, limits: { ...DEFAULT_LIMITS, providerTimeoutMs: 5 } });
  assert.equal(timed.source, 'TEMPLATE');
  assert.equal(timed.reason, 'LLM_TIMEOUT');
  const unsafe = await composeReply({ plan: { mode: 'LLM' }, provider: async () => '給我你的帳號密碼', persona: { name: 'R' }, facts: [], message: msg });
  assert.equal(unsafe.reason, 'LLM_OUTPUT_REJECTED');
  assert.equal(sanitizeReply('@go prontera'), null);
  assert.equal(Array.from(sanitizeReply('字'.repeat(200))).length, 80);
  assert.equal(wantsReply({ kind: 'AREA', text: '大家好', senderName: 'Bob' }, 'R'), false);
  assert.equal(wantsReply({ kind: 'AREA', text: 'R 你好', senderName: 'Bob' }, 'R'), true);
});

await check('SQL builders escape input and fence every command', () => {
  assert.equal(escapeSql("a'b\\c"), "a\\'b\\\\c");
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const sql = commandInsertSql({ commandId: id, charId: 1, action: 'start_farm', payload: { targetMap: "p'x" }, expectedRevision: 3, authorityEpoch: 2 });
  assert.ok(sql.includes("'LIFE_DIRECTOR',2);"));
  assert.ok(sql.startsWith('INSERT INTO persistent_agent_command') && sql.includes("p\\'x"));
  assert.throws(() => commandInsertSql({ commandId: id, charId: 1, action: 'DROP TABLE', payload: {}, expectedRevision: 1, authorityEpoch: 1 }));
  assert.throws(() => commandInsertSql({ commandId: "ld-x'1", charId: 1, action: 'start_farm', payload: {}, expectedRevision: 1, authorityEpoch: 1 }), /commandId/);
  assert.ok(stateCasUpdateSql({ charId: 1 }, 4).endsWith('WHERE char_id=1 AND revision=4;'));
  assert.ok(decisionInsertSql({ charId: 1, authorityEpoch: 1, outcome: 'WAIT', reasons: ['LIVE_STALE'] }).includes("'LIVE_STALE'"));
  assert.ok(inboxReadSql(1, 2, 3, 999).includes('LIMIT 50;'));
});

await check('genesis is reproducible, bounded and population shaped', () => {
  const a = generateGenesis(123);
  assert.deepEqual(generateGenesis(123), a);
  assert.equal(a.generatorVersion, GENESIS_VERSION);
  assert.equal(a.genesisSeed.length, 64);
  assert.notDeepEqual(generateGenesis(124).temperament, a.temperament);
  const n = 5000;
  let sum = 0; let extreme = 0; let min = 1; let max = 0;
  for (let id = 1; id <= n; id += 1) {
    const s = generateGenesis(id).temperament.sociability;
    sum += s; if (s < 0.2 || s > 0.8) extreme += 1; min = Math.min(min, s); max = Math.max(max, s);
  }
  const mean = sum / n;
  assert.ok(mean > 0.48 && mean < 0.52, `mean ${mean}`);
  assert.ok(extreme / n < 0.06, `extreme share ${extreme / n}`);
  assert.ok(min >= 0.05 && max <= 0.95);
  for (const trait of TRAITS) assert.ok(typeof a.temperament[trait] === 'number');
});

await check('temperament changes behavior weakly and in the right direction', () => {
  const lo = personalizeConfig(DEFAULT_CONFIG, { sociability: 0.2, diligence: 0.2 });
  const hi = personalizeConfig(DEFAULT_CONFIG, { sociability: 0.8, diligence: 0.8 });
  assert.ok(hi.socialBreakAfterMs < DEFAULT_CONFIG.socialBreakAfterMs && lo.socialBreakAfterMs > DEFAULT_CONFIG.socialBreakAfterMs);
  assert.ok(hi.socialBreakDurationMs > lo.socialBreakDurationMs);
  assert.ok(hi.minDwellMs > lo.minDwellMs);
  assert.ok(Math.abs(hi.socialBias) <= 0.1 && Math.abs(lo.socialBias) <= 0.1);
  assert.equal(lo.replyToAreaMentions, false);
  assert.equal(hi.replyToAreaMentions, true);
  assert.equal(personaStyle({ sociability: 0.5, diligence: 0.5, curiosity: 0.5 }), '');
  assert.ok(!/\d/.test(personaStyle({ sociability: 0.9, diligence: 0.1, curiosity: 0.9 })));
});

async function breakAt(sociability) {
  const g = { ...NEUTRAL, temperament: { ...NEUTRAL.temperament, sociability } };
  const w = makeWorld({ genesis: g });
  let t = 0;
  await step(w, t); await step(w, (t += 1000)); await step(w, (t += 1000));
  for (let i = 0; i < 400; i += 1) {
    const d = await step(w, (t += MIN));
    if (d.goal === 'SOCIAL_BREAK') return t;
  }
  return Infinity;
}

await check('a sociable resident takes its first break earlier than a quiet one', async () => {
  const social = await breakAt(0.85);
  const quiet = await breakAt(0.15);
  assert.ok(social < quiet, `social ${social} quiet ${quiet}`);
  assert.ok(Number.isFinite(quiet));
});

await check('genesis is stored once, hidden from decision records, and survives reload', async () => {
  const w = makeWorld({ genesis: null });
  await step(w, 0);
  const stored = w.states.get(900001).state.genesis;
  assert.deepEqual(stored, generateGenesis(900001));
  await step(w, 1000);
  assert.deepEqual(w.states.get(900001).state.genesis, stored);
  for (const entry of w.decisions) assert.ok(!JSON.stringify(entry).includes('sociability'));
});


await check('DeepSeek provider sends an OpenAI-compatible request and never leaks the key', async () => {
  assert.equal(createDeepSeekProvider({ apiKey: '' }), null);
  let seen;
  const fake = async (url, init) => { seen = { url, init }; return { ok: true, json: async () => ({ choices: [{ message: { content: '嗨！' } }] }) }; };
  const provider = createDeepSeekProvider({ apiKey: 'sk-test-secret', fetchImpl: fake });
  const text = await provider({ system: 'S', facts: ['打了 3 隻'], user: 'Bob: hi' });
  assert.equal(text, '嗨！');
  assert.equal(seen.url, 'https://api.deepseek.com/chat/completions');
  const body = JSON.parse(seen.init.body);
  assert.equal(body.model, 'deepseek-flash');
  assert.equal(body.messages[0].role, 'system');
  assert.ok(body.messages[0].content.includes('打了 3 隻'));
  assert.equal(seen.init.headers.authorization, 'Bearer sk-test-secret');
  assert.ok(!seen.init.body.includes('sk-test-secret'));
  const failing = createDeepSeekProvider({ apiKey: 'k', fetchImpl: async () => ({ ok: false, status: 429 }) });
  await assert.rejects(() => failing({ system: 'S', user: 'u' }), /DEEPSEEK_HTTP_429/);
  const reply = await composeReply({ plan: { mode: 'LLM' }, provider: failing, persona: { name: 'R' }, facts: [], message: { text: '你好', senderName: 'B' } });
  assert.equal(reply.source, 'TEMPLATE');
  assert.throws(() => createDeepSeekProvider({ apiKey: 'k', baseUrl: 'http://x' }), /HTTPS/);
});

const OPTIONS = Object.freeze([
  { map: 'pay_dun00', levelRange: { min: 17, max: 30 }, landing: { x: 21, y: 183 }, dungeon: true, routeCost: 5 },
  { map: 'pay_fild04', levelRange: { min: 30, max: 37 }, landing: { x: 348, y: 333 }, dungeon: false, routeCost: 3 },
  { map: 'pay_dun01', levelRange: { min: 34, max: 53 }, landing: { x: 19, y: 33 }, dungeon: true, routeCost: 6 },
  { map: 'prt_fild08', levelRange: { min: 1, max: 8 }, landing: { x: 180, y: 360 }, dungeon: false, routeCost: 1 },
]);
const T5 = (over = {}) => ({ sociability: 0.5, risk: 0.5, diligence: 0.5, curiosity: 0.5, sensitivity: 0.5, ...over });

await check('hunt map fits the level and ignores maps that are too weak or too strong', () => {
  const r = selectHuntMap({ baseLevel: 40, options: OPTIONS, temperament: T5() });
  assert.equal(r.choice.map, 'pay_fild04');
  assert.deepEqual(r.choice.anchor, { x: 348, y: 333 });
  assert.ok(r.reasons.includes('HUNT_MAP_LEVEL_FIT'));
  assert.equal(selectHuntMap({ baseLevel: 90, options: OPTIONS }).choice, null);
  assert.deepEqual(selectHuntMap({ baseLevel: 90, options: OPTIONS }).reasons, ['HUNT_MAP_NO_LEVEL_FIT']);
  assert.equal(selectHuntMap({ baseLevel: 0, options: OPTIONS }).choice, null);
});

await check('risk shifts the level preference; cautious residents avoid dungeons', () => {
  const bold = selectHuntMap({ baseLevel: 40, options: OPTIONS, temperament: T5({ risk: 0.95 }) });
  assert.equal(bold.choice.map, 'pay_dun01');
  const pair = [
    { map: 'x_dun', levelRange: { min: 15, max: 21 }, landing: { x: 1, y: 1 }, dungeon: true, routeCost: 1 },
    { map: 'x_fild', levelRange: { min: 17, max: 22 }, landing: { x: 2, y: 2 }, dungeon: false, routeCost: 1 },
  ];
  assert.equal(selectHuntMap({ baseLevel: 22, options: pair, temperament: T5({ risk: 0.34 }) }).choice.map, 'x_fild');
  assert.equal(selectHuntMap({ baseLevel: 22, options: pair, temperament: T5({ risk: 0.36 }) }).choice.map, 'x_dun');
});

await check('ties keep the previous map unless the resident is curious; result is deterministic', () => {
  const tie = [
    { map: 'a_fild', levelRange: { min: 36, max: 38 }, landing: { x: 1, y: 1 }, dungeon: false, routeCost: 5 },
    { map: 'b_fild', levelRange: { min: 36, max: 38 }, landing: { x: 2, y: 2 }, dungeon: false, routeCost: 5 },
  ];
  assert.equal(selectHuntMap({ baseLevel: 40, options: tie, previousMap: 'b_fild' }).choice.map, 'b_fild');
  assert.equal(selectHuntMap({ baseLevel: 40, options: tie, previousMap: 'b_fild', temperament: T5({ curiosity: 0.9 }) }).choice.map, 'a_fild');
  assert.equal(selectHuntMap({ baseLevel: 40, options: [...tie].reverse() }).choice.map, 'a_fild');
});

await check('catalog projection keeps only farm-selectable maps with landing and level data', () => {
  const rows = new Map([
    ['pay_fild04', { map: 'pay_fild04', kind: 'farm', farmSelectionAvailable: true, landing: { x: 348, y: 333, source: 's' } }],
    ['gef_fild13', { map: 'gef_fild13', kind: 'farm', farmSelectionAvailable: false, landing: { x: 1, y: 1 } }],
    ['payon', { map: 'payon', kind: 'town', farmSelectionAvailable: false, landing: { x: 1, y: 1 } }],
    ['nolanding', { map: 'nolanding', kind: 'farm', farmSelectionAvailable: true, landing: null }],
  ]);
  const opts = huntOptionsFromCatalog(rows, { maps: { pay_fild04: { levelRange: { min: 30, max: 37 }, dungeon: false } } },
    { maps: [{ map: 'pay_fild04', standardRouteCost: 3 }] });
  assert.deepEqual(opts, [{ map: 'pay_fild04', levelRange: { min: 30, max: 37 }, landing: { x: 348, y: 333 }, dungeon: false, routeCost: 3 }]);
});

await check('resident hunts a level-fit map and re-chooses only after death recovery, never mid-hunt', async () => {
  const w = makeWorld();
  w.ch.baseLevel = 40;
  const load = w.io.loadObservation;
  w.io.loadObservation = async (s, now) => ({ ...(await load(s, now)), huntOptions: OPTIONS });
  let t = 0;
  let d = await step(w, t);
  assert.equal(w.commands.get(d.commandId).payload.targetMap, 'pay_fild04');
  assert.ok(d.reasons.includes('HUNT_MAP:pay_fild04'));
  d = await step(w, (t += 1000));
  assert.equal(d.commandAction, 'start_farm');
  assert.equal(w.commands.get(d.commandId).payload.targetMap, 'pay_fild04');
  w.ch.farmMap = 'pay_fild04';
  w.ch.baseLevel = 52;
  d = await step(w, (t += 30 * MIN));
  assert.equal(d.outcome, 'CONTINUE');
  assert.ok(!d.reasons.some((r) => r.startsWith('HUNT_MAP')));
  w.event('DEATH_RECOVERED');
  d = await step(w, (t += MIN));
  assert.ok(d.reasons.includes('HUNT_MAP:pay_dun01') && d.reasons.includes('HUNT_MAP_CHANGED'));
  assert.equal(d.commandAction, 'stop_farm');
  w.ch.farmMap = null;
  d = await step(w, (t += 1000));
  assert.equal(d.commandAction, 'world_map_teleport');
  assert.equal(w.commands.get(d.commandId).payload.targetMap, 'pay_dun01');
});

await check('no level-fit map cools HUNT down instead of issuing a command', async () => {
  const w = makeWorld();
  w.ch.baseLevel = 99;
  const load = w.io.loadObservation;
  w.io.loadObservation = async (s, now) => ({ ...(await load(s, now)), huntOptions: OPTIONS });
  const d = await step(w, 0);
  assert.notEqual(d.goal, 'HUNT');
  assert.ok(![...w.commands.values()].some((c) => c.action === 'start_farm'));
});

const DAYMS = 86_400_000;
const LEGAL = OPTIONS.filter((o) => o.map !== 'prt_fild08');

await check('mood moves with the day, stays bounded, drifts back and never changes temperament', () => {
  const tp = { sociability: 0.6, risk: 0.5, diligence: 0.5, curiosity: 0.5, sensitivity: 0.7 };
  const before = structuredClone(tp);
  let m = initialMood(tp);
  const start = { ...m };
  for (let i = 0; i < 5; i++) m = reconcileMood(m, { kills: 50, loot: 5, deaths: 3, talkers: 0, huntHours: 3 }, tp);
  assert.ok(m.stress > start.stress && m.confidence < start.confidence && m.loneliness > start.loneliness);
  for (const v of Object.values(m)) assert.ok(v >= 0.05 && v <= 0.95);
  const once = reconcileMood(start, { kills: 0, loot: 0, deaths: 99, talkers: 0, huntHours: 1 }, tp);
  assert.ok(once.stress - start.stress <= 0.2 + 1e-9);
  let calm = m;
  for (let i = 0; i < 20; i++) calm = reconcileMood(calm, { kills: 0, loot: 0, deaths: 0, talkers: 1, huntHours: 0 }, tp);
  assert.ok(Math.abs(calm.stress - start.stress) < 0.1);
  assert.deepEqual(tp, before);
  assert.ok(effectiveTemperament(tp, m).risk < tp.risk);
  const words = moodWords(m, tp);
  assert.ok(words.includes('壓力有點大') && !/\d/.test(words));
});

await check('a new mood is added by registering one definition', () => {
  const defs = [...MOOD_DEFS, { key: 'gratitude', baseline: () => 0.3, daily: (d) => d.talkers * 0.05,
    words: ['', '心懷感激'], effects: (v, b) => ({ social: (v - b) * 0.5 }) }];
  let m = initialMood({}, defs);
  assert.equal(m.gratitude, 0.3);
  m = reconcileMood(m, { kills: 0, loot: 0, deaths: 0, talkers: 3, huntHours: 0 }, {}, defs);
  assert.ok(m.gratitude > 0.3);
  assert.ok(moodWords(m, {}, defs).includes('心懷感激'));
  assert.ok(moodEffects(m, {}, defs).social > 0);
});

await check('rule plan follows parameters only: same input same plan; stress rests, loneliness socializes', () => {
  const base = { charId: 1, day: 10, experience: {}, options: LEGAL, baseLevel: 40, previousMap: null };
  const tp = T5({ sociability: 0.6 });
  const a = ruleDayPlan({ ...base, temperament: tp }), b = ruleDayPlan({ ...base, charId: 2, day: 11, temperament: tp });
  assert.equal(a.motive, b.motive);
  assert.deepEqual(a.maps, b.maps);
  const stressed = { ...initialMood(tp), stress: 0.95, socialDesire: 0.3 };
  assert.equal(ruleDayPlan({ ...base, temperament: T5(), mood: stressed }).motive, 'REST');
  const lonely = { ...initialMood(tp), socialDesire: 0.95, loneliness: 0.9 };
  assert.equal(ruleDayPlan({ ...base, temperament: tp, mood: lonely }).motive, 'SOCIALIZE');
});

const FACTS = buildDayFacts({ events: [{ type: 'MONSTER_KILL', map: 'pay_fild04' }, { type: 'MONSTER_KILL', map: 'pay_fild04' },
  { type: 'PLAYER_DEATH', map: 'pay_fild04' }], messages: [{ senderName: 'Bob' }], mapNames: { pay_fild04: '蘇克拉特沙漠' } });
const reflectArgs = (provider, over = {}) => ({ provider, charId: 7, name: 'Aldric', style: '個性：偏謹慎。', moodText: '',
  temperament: T5(), mood: null, experience: {}, options: LEGAL, baseLevel: 40, previousMap: null, facts: FACTS,
  knownNames: ['Bob', 'Eve'], now: 10 * DAYMS, usage: { calls: [] }, limits: DEFAULT_LIMITS, ...over });
const llm = (obj) => async (prompt) => { llm.last = prompt; return typeof obj === 'string' ? obj : JSON.stringify(obj); };

await check('one LLM call returns diary and tomorrow plan; the plan is exactly what the resident will do', async () => {
  const r = await reflectDay(reflectArgs(llm({ diary: '今天在蘇克拉特沙漠打倒 2 隻怪，倒下 1 次，還和Bob聊了幾句。', facts: ['F1', 'F2', 'F3'],
    tomorrow: { motive: 'LEVEL_UP', maps: ['pay_dun01', 'hack_map', 'pay_fild04'], reason: '想變強，去洞穴試試' } })));
  assert.equal(r.called, true);
  assert.equal(r.diary.source, 'LLM');
  assert.deepEqual(r.plan.maps, ['pay_dun01', 'pay_fild04']);
  assert.equal(r.plan.source, 'LLM');
  assert.equal(llm.last.temperature, 0.3);
  assert.ok(llm.last.system.includes('偏謹慎') && !/0\.\d/.test(llm.last.system));
  assert.ok(llm.last.user.includes('F1：在蘇克拉特沙漠打倒 2 隻怪物'));
});

await check('a diary that invents facts is replaced by the factual diary, a good plan is kept', async () => {
  const r = await reflectDay(reflectArgs(llm({ diary: '今天打倒 50 隻怪，還和Eve組隊。', facts: ['F1'],
    tomorrow: { motive: 'EXPLORE', maps: ['pay_dun01'], reason: '去新地方' } })));
  assert.equal(r.diary.source, 'FACTUAL');
  assert.ok(r.diary.fallback.startsWith('LLM_DIARY_UNBACKED'));
  assert.equal(r.diary.text, '在蘇克拉特沙漠打倒 2 隻怪物。在蘇克拉特沙漠倒下 1 次。和Bob聊了 1 句。');
  assert.equal(r.plan.source, 'LLM');
  assert.equal(r.plan.motive, 'EXPLORE');
});

await check('bad motive, broken JSON, errors and caps all fall back to rules', async () => {
  let r = await reflectDay(reflectArgs(llm({ diary: '今天在蘇克拉特沙漠打倒 2 隻怪。', facts: ['F1'], tomorrow: { motive: 'KILL_PLAYERS', maps: ['pay_dun01'] } })));
  assert.equal(r.plan.source, 'RULE');
  assert.equal(r.diary.source, 'LLM');
  r = await reflectDay(reflectArgs(llm('我明天想去打怪')));
  assert.equal(r.plan.source, 'RULE');
  assert.equal(r.diary.source, 'FACTUAL');
  r = await reflectDay(reflectArgs(async () => { throw new Error('down'); }));
  assert.equal(r.plan.fallback, 'LLM_UNAVAILABLE');
  let called = false;
  const full = { calls: Array.from({ length: DEFAULT_LIMITS.globalDay }, (_, i) => ({ at: 10 * DAYMS - i, residentId: 99 })) };
  r = await reflectDay(reflectArgs(async () => { called = true; return '{}'; }, { usage: full }));
  assert.equal(called, false);
  assert.equal(r.plan.fallback, 'GLOBAL_DAILY_CAP');
});

function dayWorld(provider) {
  const w = makeWorld();
  w.ch.baseLevel = 40;
  w.diaries = [];
  w.dayEvents = new Map();
  const load = w.io.loadObservation;
  w.io.loadObservation = async (s, now) => ({ ...(await load(s, now)), huntOptions: OPTIONS, mapNames: { pay_fild04: '蘇克拉特沙漠' } });
  w.io.loadDayRecord = async (charId, day) => w.dayEvents.get(day) ?? { events: [], messages: [] };
  w.io.saveDiary = async (d) => { w.diaries.push(d); };
  w.provider = provider;
  return w;
}

await check('day rollover: one reflection, diary saved, and the resident goes where the LLM planned', async () => {
  let calls = 0;
  const provider = async () => { calls += 1; return JSON.stringify({ diary: '今天在蘇克拉特沙漠打倒 2 隻怪。', facts: ['F1'],
    tomorrow: { motive: 'LEVEL_UP', maps: ['pay_dun01'], reason: '想去洞穴練功' } }); };
  const w = dayWorld(provider);
  const t0 = 10 * DAYMS - 8 * 3_600_000 + 1000;              // 00:00:01 Taipei, game day 10
  let d = await step(w, t0, { provider });
  assert.ok(d.reasons.includes('DAY_PLAN:RULE:LEVEL_UP') || d.reasons.some((r) => r.startsWith('DAY_PLAN:RULE:')));
  assert.equal(calls, 0);
  w.dayEvents.set(10, { events: [{ type: 'MONSTER_KILL', map: 'pay_fild04' }, { type: 'MONSTER_KILL', map: 'pay_fild04' }], messages: [] });
  await step(w, t0 + 1000, { provider });
  d = await step(w, t0 + DAYMS, { provider });                 // game day 11
  assert.equal(calls, 1);
  assert.equal(w.diaries.length, 1);
  assert.equal(w.diaries[0].day, 10);
  assert.equal(w.diaries[0].diary.source, 'LLM');
  assert.ok(d.reasons.includes('DIARY:LLM') && d.reasons.includes('DAY_PLAN:LLM:LEVEL_UP'));
  await step(w, t0 + DAYMS + 1000, { provider });
  assert.equal(calls, 1);                                      // no second reflection the same day
  const s = w.states.get(900001).state;
  assert.deepEqual(s.dayPlan.maps, ['pay_dun01']);
  assert.equal(chooseHuntTarget(s, { live: { baseLevel: 40 }, huntOptions: OPTIONS }).choice.map, 'pay_dun01');
  assert.ok(chooseHuntTarget(s, { live: { baseLevel: 40 }, huntOptions: OPTIONS }).reasons.includes('HUNT_MAP_BY:DAY_PLAN'));
});

await check('a planned map that is no longer legal is skipped; experience decides instead', () => {
  const s = { dayPlan: { motive: 'LEVEL_UP', maps: ['mjolnir_08'] }, experience: {}, genesis: { temperament: T5() }, mood: null };
  const r = chooseHuntTarget(s, { live: { baseLevel: 40 }, huntOptions: OPTIONS });
  assert.ok(r.reasons.includes('HUNT_MAP_BY:EXPERIENCE'));
  assert.notEqual(r.choice.map, 'mjolnir_08');
});

await check('lived experience changes the choice: a cautious resident avoids where it keeps dying', () => {
  const base = { dayPlan: null, genesis: { temperament: T5({ risk: 0.2 }) }, mood: null };
  const first = chooseHuntTarget({ ...base, experience: {} }, { live: { baseLevel: 40 }, huntOptions: LEGAL }).choice.map;
  const bad = { [first]: { huntMs: 3 * 3_600_000, kills: 100, loot: 10, deaths: 9, visits: 3, lastAt: 1 } };
  const next = chooseHuntTarget({ ...base, experience: bad }, { live: { baseLevel: 40 }, huntOptions: LEGAL }).choice.map;
  assert.notEqual(next, first);
});

await check('motive and mood shape the day rhythm through config only', () => {
  const rest = motiveConfig(DEFAULT_CONFIG, 'REST', null, T5());
  assert.ok(rest.socialBreakAfterMs < DEFAULT_CONFIG.socialBreakAfterMs);
  assert.ok(rest.socialBreakDurationMs > DEFAULT_CONFIG.socialBreakDurationMs);
  const lonely = motiveConfig(DEFAULT_CONFIG, 'LEVEL_UP', { ...initialMood(T5()), socialDesire: 0.9, loneliness: 0.8 }, T5());
  assert.ok(lonely.socialBias > 0);
  assert.equal(motiveConfig(DEFAULT_CONFIG, 'LEVEL_UP', null, T5()).socialBreakAfterMs, DEFAULT_CONFIG.socialBreakAfterMs);
});

await check('diary SQL keeps facts and plan, escapes text and rejects unknown sources', () => {
  const sql = diaryInsertSql({ charId: 7, day: 10, diary: { text: "今天'很好'", factIds: ['F1'], source: 'LLM' }, facts: FACTS, plan: { motive: 'REST' } });
  assert.ok(sql.startsWith('INSERT IGNORE INTO life_director_diary'));
  assert.ok(sql.includes("今天\\'很好\\'") && sql.includes('"motive":"REST"'));
  assert.throws(() => diaryInsertSql({ charId: 7, day: 10, diary: { text: 'x', source: 'OTHER' } }), /diary.source/);
});

await check('route cost starts from the resident home town through the shared planner (G8L-80)', () => {
  const fakePlan = (graph, from, to) => (graph[from]?.[to] ? { route: [{ map: from }, { map: to }], hops: graph[from][to] } : { route: null, reason: 'no_direct_route' });
  const graph = { payon: { pay_fild04: 3, gef_fild02: 6 } };
  const costs = homeRouteCosts({ graph, homeMap: 'payon', maps: ['pay_fild04', 'gef_fild02', 'payon', 'far_away'], plan: fakePlan });
  assert.equal(costs.get('pay_fild04'), 60);
  assert.equal(costs.get('gef_fild02'), 120);
  assert.equal(costs.get('payon'), 0);
  assert.equal(costs.get('far_away'), 200);
  const rows = new Map([
    ['pay_fild04', { map: 'pay_fild04', kind: 'farm', farmSelectionAvailable: true, landing: { x: 1, y: 1 } }],
    ['gef_fild02', { map: 'gef_fild02', kind: 'farm', farmSelectionAvailable: true, landing: { x: 2, y: 2 } }],
  ]);
  const info = { maps: { pay_fild04: { levelRange: { min: 34, max: 38 } }, gef_fild02: { levelRange: { min: 34, max: 38 } } } };
  const registry = { maps: [{ map: 'pay_fild04', standardRouteCost: 60 }, { map: 'gef_fild02', standardRouteCost: 60 }] };
  const opts = huntOptionsFromCatalog(rows, info, registry, costs);
  assert.deepEqual(opts.map((o) => o.routeCost), [60, 120]);
  const s = { dayPlan: null, experience: {}, genesis: { temperament: T5() }, mood: null };
  assert.equal(chooseHuntTarget(s, { live: { baseLevel: 40 }, huntOptions: opts }).choice.map, 'pay_fild04');
  const prontera = huntOptionsFromCatalog(rows, info, registry);
  assert.deepEqual(prontera.map((o) => o.routeCost), [60, 60]);
});

await check('distance weighs against level fit without capping early', () => {
  const opt = (routeCost) => ({ map: 'm', levelRange: { min: 37, max: 37 }, landing: { x: 1, y: 1 }, dungeon: false, routeCost });
  const at = (c) => scoreMap({ option: opt(c), baseLevel: 40, experience: {}, temperament: T5() }).parts.distance;
  assert.ok(at(20) > at(60) && at(60) > at(160));
  assert.equal(at(1000), at(200));
});

await check('AUTONOMOUS never touches equipment; WORLD_OWNED equipment waits for its executor', () => {
  for (const action of ['equip_item', 'unequip_item', 'card_insert', 'service_refine_item']) {
    assert.deepEqual(checkAction('AUTONOMOUS', { action }), { ok: false, reason: 'EQUIPMENT_RESERVED_FOR_OWNER' });
    assert.deepEqual(checkAction('WORLD_OWNED', { action }), { ok: false, reason: 'WORLD_OWNED_EQUIPMENT_NOT_IMPLEMENTED' });
    assert.equal(checkAction('WORLD_OWNED', { action }, { worldOwnedEquipment: true }).ok, true);
  }
  for (const action of ['service_shop_sell', 'service_storage_deposit', 'service_storage_withdraw']) {
    assert.equal(checkAction('AUTONOMOUS', { action, payload: { itemKind: 'CONSUMABLE' } }).ok, true);
    assert.equal(checkAction('AUTONOMOUS', { action, payload: { itemKind: 'ETC' } }).ok, true);
    assert.equal(checkAction('AUTONOMOUS', { action, payload: { itemKind: 'WEAPON' } }).reason, 'EQUIPMENT_RESERVED_FOR_OWNER');
    assert.equal(checkAction('AUTONOMOUS', { action, payload: {} }).reason, 'EQUIPMENT_RESERVED_FOR_OWNER');
  }
  for (const action of ['world_map_teleport', 'start_farm', 'stop_farm', 'social_private', 'service_enter'])
    assert.equal(checkAction('AUTONOMOUS', { action }).ok, true);
  assert.equal(checkAction('PLAYER_DIRECTED', { action: 'start_farm' }).reason, 'AUTHORITY_NOT_OWNED');
});

await check('a refused equipment command is never enqueued and the refusal is recorded', async () => {
  const w = makeWorld();
  const equipDecide = (s) => ({ outcome: Outcome.ISSUE, reasons: ['TEST'], nextState: { ...structuredClone(s), pendingCommand: { goal: 'HUNT', step: 'X', commandId: null } },
    command: { action: 'equip_item', payload: { inventoryIndex: 3 }, issuer: 'LIFE_DIRECTOR', authorityEpoch: 1, expectedRevision: 10 } });
  for (const [authority, reason] of [['WORLD_OWNED', 'WORLD_OWNED_EQUIPMENT_NOT_IMPLEMENTED'], ['AUTONOMOUS', 'EQUIPMENT_RESERVED_FOR_OWNER']]) {
    w.states.clear();
    w.io.listResidents = async () => [{ charId: 900001, accountId: 800001, name: 'Resident01', authority, authorityEpoch: 1, profile: PROFILE, genesis: NEUTRAL }];
    const out = await runTick({ io: w.io, now: 0, decideFn: equipDecide });
    const d = out.decisions[0];
    assert.equal(d.outcome, 'DENIED');
    assert.equal(d.commandId, null);
    assert.ok(d.reasons.includes(`PERMISSION_DENIED:${reason}:equip_item`));
    assert.equal(w.commands.size, 0);
    assert.equal(w.states.get(900001).state.pendingCommand, null);
  }
});

await check('teleport is narrated as the keeper helping: request first, arrival only after Native confirms', async () => {
  const w = makeWorld();
  let d = await step(w, 0);
  assert.equal(d.commandAction, 'world_map_teleport');
  assert.ok(d.thoughts.includes('請求海姆·馬斯克·達爾協助，傳送至prt_fild08'));
  assert.ok(!d.thoughts.some((t) => t.includes('抵達')));
  d = await step(w, 1000);
  assert.ok(d.thoughts.includes('在海姆·馬斯克·達爾的協助下，抵達prt_fild08'));
  d = await step(w, 2000);
  assert.ok(!d.thoughts.some((t) => t.includes('抵達')));
});

await check('keeper refusals are told in the world, other rejections stay silent', () => {
  const before = { pendingCommand: { step: 'TRAVEL', commandId: 'c1' }, voice: { travel: { action: 'world_map_teleport', map: 'pay_dun01', kind: 'farm', commandId: 'c1' } } };
  const lines = (reason) => voiceLines({ before, next: {}, decision: { reasons: [] }, command: null,
    observation: { pendingCommand: { status: 'REJECTED', reason }, live: {} } }).map((l) => l.text);
  assert.deepEqual(lines('WORLD_MAP_TELEPORT_COOLDOWN'), ['海姆·馬斯克·達爾要我稍等一下再出發']);
  assert.deepEqual(lines('INSUFFICIENT_ZENY'), ['盤纏不夠，海姆·馬斯克·達爾沒辦法送我']);
  assert.deepEqual(lines('SUPPLY_REQUIRED'), ['補給不夠，先整理一下再出發']);
  assert.deepEqual(lines('WORLD_MAP_SAFE_LANDING_UNAVAILABLE'), []);
});

await check('World Tree trips for services and socializing also call the keeper; inside the hub the character walks', () => {
  assert.equal(serviceRequestLine('MERCHANT', 'payon'), '請求海姆·馬斯克·達爾協助，前往世界樹找商人');
  assert.equal(serviceRequestLine('KAFRA', 'pay_fild04'), '請求海姆·馬斯克·達爾協助，前往世界樹找倉庫');
  assert.equal(serviceRequestLine('REFINE', 'payon'), '請求海姆·馬斯克·達爾協助，前往世界樹找精煉師');
  assert.equal(serviceRequestLine('MERCHANT', 'g8l_hub'), '走去世界樹的商人那裡');
  assert.equal(travelRequestLine({ targetMap: 'g8l_hub', kind: 'town' }, {}), '請求海姆·馬斯克·達爾協助，前往世界樹');
  const before = { pendingCommand: { commandId: 's1' }, voice: { travel: { action: 'service_enter', map: 'g8l_hub', kind: 'MERCHANT', commandId: 's1' } } };
  const after = (entryMode) => voiceLines({ before, next: {}, decision: { reasons: [] }, command: null,
    observation: { pendingCommand: { status: 'CONFIRMED', result: { entryMode } }, live: { map: 'g8l_hub' } } }).map((l) => l.text);
  assert.deepEqual(after('CROSS_MAP'), ['在海姆·馬斯克·達爾的協助下，抵達世界樹']);
  assert.deepEqual(after('SAME_MAP'), []);
  const cmd = { action: 'service_enter', payload: { serviceKind: 'MERCHANT' } };
  const issued = voiceLines({ before: {}, next: {}, decision: { reasons: [] }, command: cmd, observation: { live: { map: 'payon' } } });
  assert.equal(issued[0].text, '請求海姆·馬斯克·達爾協助，前往世界樹找商人');
  assert.equal(nextVoiceState({ before: {}, command: cmd, commandId: 's9', observation: { live: {} }, lines: issued }).travel.map, 'g8l_hub');
});

await check('voice lines never mention a player or control, never repeat back to back, never show codes', () => {
  const t = { sociability: 0.8, risk: 0.2 };
  const all = voiceLines({ before: {}, next: { genesis: { temperament: t }, dayPlan: { reason: '想變強' } },
    decision: { reasons: ['DEATH_RECOVERED', 'HUNT_MAP_CHANGED', 'GOAL_BLOCKED:X', 'SOCIAL_BREAK_DUE', 'SOCIAL_BREAK_COMPLETE', 'RESUME_PARENT_GOAL'] },
    command: { action: 'world_map_teleport', payload: { targetMap: 'payon', kind: 'town' } },
    observation: { live: { reflexActive: true, map: 'x' }, mapNames: { payon: '斐揚' } }, dayReasons: ['DAY_PLAN:LLM:LEVEL_UP'] });
  assert.ok(all.length >= 6);
  for (const l of all) {
    assert.ok(!FORBIDDEN_WORDS.some((word) => l.text.includes(word)), l.text);
    assert.ok(!/[A-Z_]{4,}/.test(l.text), l.text);
  }
  assert.ok(all.some((l) => l.text === '那裡太危險了，換個地方吧'));
  const again = voiceLines({ before: { voice: { lastText: '這樣行不通，先換個做法' } }, next: {}, decision: { reasons: ['GOAL_BLOCKED:X'] }, command: null, observation: { live: {} } });
  assert.equal(again.length, 0);
});

await check('thought SQL keeps kind, text and source apart and prunes to the newest 200', () => {
  const sql = thoughtInsertSql(7, [{ kind: 'THOUGHT', text: "走去'商人'那裡", sourceReason: 'HUB_SERVICE:MERCHANT' }]);
  assert.ok(sql.startsWith('INSERT INTO life_director_thought') && sql.includes("走去\\'商人\\'那裡") && sql.includes('HUB_SERVICE:MERCHANT'));
  assert.throws(() => thoughtInsertSql(7, [{ kind: 'OTHER', text: 'x' }]), /thought.kind/);
  assert.ok(thoughtPruneSql(7).includes('LIMIT 200'));
});

console.log(`LIFE_DIRECTOR_V1_PASS checks=${passes}`);
