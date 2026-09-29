// Life Director V1 deterministic tests. No database, network or runtime.
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, Outcome, decide, initialState } from '../ops/life-director/policy.mjs';
import { DEFAULT_LIMITS, composeReply, planReply, sanitizeReply, wantsReply } from '../ops/life-director/dialogue.mjs';
import { commandInsertSql, decisionInsertSql, escapeSql, inboxReadSql, stateCasUpdateSql } from '../ops/life-director/store.mjs';
import { runTick } from '../ops/life-director/worker.mjs';
import { GENESIS_VERSION, TRAITS, generateGenesis, personaStyle, personalizeConfig } from '../ops/life-director/genesis.mjs';
import { createDeepSeekProvider } from '../ops/life-director/providers/deepseek.mjs';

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
  const sql = commandInsertSql({ commandId: "x'1", charId: 1, action: 'start_farm', payload: { targetMap: "p'x" }, expectedRevision: 3, authorityEpoch: 2 });
  assert.ok(sql.includes("'LIFE_DIRECTOR',2);"));
  assert.ok(sql.includes("x\\'1"));
  assert.throws(() => commandInsertSql({ commandId: 'a', charId: 1, action: 'DROP TABLE', payload: {}, expectedRevision: 1, authorityEpoch: 1 }));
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

console.log(`LIFE_DIRECTOR_V1_PASS checks=${passes}`);
