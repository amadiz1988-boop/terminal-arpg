// G8L-211 odin-audio W4 (DESIGN §5 on the real wiring): a fixture combat frame goes through the page's own code
// (app.js state-stream listener -> combatLogReady / createCombatLog -> the one combat-timeline -> LOG renderer,
// combat-audio sound exit, damage numbers) with Odin's Eye closed (odin-eye.js is not even loaded). Three timed rows
// are recorded where they leave the page: LOG rows when #log gets them, sounds when the audio exit is asked to play
// (reportCombatSound 'ro-combat-sound'), numbers when #damageFloatLayer gets them. They are compared with zero tolerance
// to rows derived here from the roBrowserLegacy b6ee6af5 (RBL) rules and the W3 client data files read directly
// (docs/ro-asset-index/*.json); nothing below imports the product's expansion or profile code for the expectation.
import assert from 'node:assert/strict';
import { eyeNumberNodes } from './lib/damage-gl-double.mjs';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createCombatLog, combatEventLine } from '../ops/ro-stack/dashboard/combat-log-push.mjs';
import * as combatAudioModule from '../ops/ro-stack/dashboard/combat-audio.mjs';
import * as combatProfileModule from '../ops/ro-stack/dashboard/combat-act-profile.mjs';
import * as damageFxModule from '../ops/ro-stack/dashboard/damage-fx-view.mjs';
import { createLookAssets } from '../ops/ro-stack/dashboard/ro-look-assets.mjs';
import { base, events, item, epoch, atMs as A } from './fixtures/g285-combat-frame.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const json = file => JSON.parse(read(file).replace(/^﻿/, ''));
const app = playerPageSource();
function extract(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return app.slice(start, app.indexOf('\n}', start) + 2);
}

// ---- RBL rules and client data, independent of the product ----
const RBL = { MULTIHIT: 200, DEATH_SYNC: 200, DIR: 4, MOTION: 6 }; // Entity.js:96-97; Renderer/Entity/Entity.js:227; DBManager.js:1574
const ACTION = { ATTACK1: 5, ATTACK2: 10, ATTACK3: 11, HURT: 6, MOB_ATTACK: 2, MOB_HURT: 3, MOB_DIE: 4 }; // EntityAction.js:159-174, :222-230
const PLAY_DELAY = 200; // decision q6 (12/15: 300 -> 200)
const layers = json('docs/ro-asset-index/layer-act-sounds.json');
const weaponAction = json('docs/ro-asset-index/weapon-action.json');
const mobSounds = json('docs/ro-asset-index/mob-act-sounds.json').monsters;
const SHORT_SWORD = 1; // RBL DBManager.js getWeaponType: item / view 1200-1249, 13000-13099 are short swords
const HIT_FILE = { 1: '_hit_sword.wav' }; // RBL WeaponHitSoundTable.js (decision q4); R9
const JOB_HIT = { 6: 'player_wooden_male.wav' }; // RBL JobHitSoundTable.js THIEF; R8
const SELF = 2000001, MOB = 110000123, MOB2 = 110000124, PORING = 1002, FABRE = 1007, CID = 150001, THIEF = 6;
const NAMES = { [PORING]: '波利', [FABRE]: '綠蟲' };

// The sound frames of one ACT action of the thief body (layer-act-sounds sigs: the group holding that action index).
function bodyEvents(job, sex, act) {
  const body = layers.jobLayers.bodies.find(b => b.jobId === job && b.sex === sex);
  const group = layers.sigs[body.sig]?.find(g => g.actions.includes(act));
  return group ? group.events.map(([frame, file]) => ({ ms: frame * group.frameMs, frame, file, frameMs: group.frameMs })) : [];
}
function thiefAttackAction(type) { // RBL DB.getWeaponAction(weapon, job, sex), sex 1 = male
  const job = weaponAction.weaponAction.jobs[THIEF];
  const table = weaponAction.weaponAction.tables[Array.isArray(job) ? job[1] : job];
  return [ACTION.ATTACK1, ACTION.ATTACK2, ACTION.ATTACK3][table[type] ?? 0];
}
const mobMotion = (mob, kind) => mob[kind]?.dirDiff?.[RBL.DIR] ?? mob[kind];

// One own attack on a Poring: [ms after T0, file] sounds, [ms, damage] numbers, LOG at the first number (DESIGN §3.1).
function ownAttack({ amo, dmg, ty = 0, div = 1 }) {
  const swing = bodyEvents(THIEF, 'male', thiefAttackAction(SHORT_SWORD) * 8 + RBL.DIR) // EntityRender.js:768-769
    .map(e => [e.frame * (amo / RBL.MOTION), e.file]); // MapEngine/Entity.js:642 animSpeed = attackMT / m_attackMotion
  const hits = ty === 8 && dmg > 1 ? [[amo, dmg / 2], [amo + RBL.MULTIHIT, dmg / 2]] : [[amo, dmg]]; // Entity.js:720-814
  const sounds = [...swing];
  const hurt = mobMotion(mobSounds[PORING], 'hurt');
  hits.forEach(([at], i) => {
    if (dmg > 0) sounds.push([at, HIT_FILE[SHORT_SWORD]]);
    const next = hits[i + 1]?.[0] ?? Infinity; // a later HURT setAction cuts this one (EntityAction.js:130-145)
    if (dmg > 0) for (const e of hurt.events) if (at + e.ms <= next) sounds.push([at + e.ms, e.file]);
  });
  const parts = hits.map(h => Math.floor(h[1]));
  const text = `攻擊 ${NAMES[PORING]} (${MOB}) 造成 ${parts.length > 1 ? `${parts[0]}*${parts.length}` : parts[0]} 傷害`;
  return { sounds, hits: hits.map(([at, d]) => [at, Math.floor(d)]), log: [hits[0][0], text], last: hits.at(-1)[0] };
}

// ---- fixtures: the N1 ATTACK_ACT shape (DESIGN §4.1) inside the G8L-285 combat frame envelope ----
let cs = 0;
const act = (at, facts, patch = {}) => item(++cs, { eventType: 'ATTACK_ACT', atMs: at, source: 'rathena.clif.damage',
  facts: { s: SELF, t: MOB, sk: 'pc', tk: 'mob', sc: 0, tc: PORING, amo: 500, dmo: 288, dmg: 100, dmg2: 0, div: 1, ty: 0, skl: 0, lv: 0, ...facts }, ...patch });
const kill = (at, patch = {}) => item(++cs, { eventType: 'MONSTER_KILL', atMs: at, source: 'rathena.mob.dead',
  facts: { mobId: PORING, entityId: MOB, attribution: 'RATHENA_FINAL_KILL_CREDIT', evidenceKind: 'MOB_DEAD_FINAL' }, ...patch });

class Node {
  children = []; dataset = {}; textContent = ''; className = ''; title = ''; style = { setProperty() {} };
  setAttribute(name, value) { this[name] = value; }
  classList = { add() {}, contains: () => false, toggle() {}, remove() {} };
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); this.onAppend?.(node); } }
  insertBefore(node, reference) { node.parent = this; this.children.splice(this.children.indexOf(reference), 0, node); this.onAppend?.(node); }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0]; }
  get lastElementChild() { return this.children.at(-1); }
  querySelector(selector) { return selector === 'span' ? this.children[1] : null; }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  replaceChildren() { this.children = []; }
  getBoundingClientRect() { return { top: 0, bottom: 400, left: 0, right: 300 }; }
  clientHeight = 0; scrollHeight = 0; scrollTop = 0;
}

const equipment = json('docs/ro-asset-index/equipment.json');
const lookAssets = createLookAssets({ equipment: equipment.entries });

// The page on a virtual clock: one animation frame per millisecond (so a cue at an integer ms is drawn at that ms),
// none while the tab is hidden. Odin's Eye is not loaded.
function page({ look = { job: THIEF, sex: 1, weapon: 1201, shield: 0 }, context = 'running', eyeOpen = false } = {}) {
  const clock = { t: A, frames: [], hidden: [] };
  const rows = { log: [], sound: [], started: [], picture: [], urls: [], untimedFloats: 0, numbers: [], eyeNumbers: [] };
  const nodes = { '#log': new Node(), '#logLatency': new Node(), '#damageFloatLayer': new Node(), '#eyeDamageLayer': new Node() };
  nodes['#log'].onAppend = node => rows.log.push([clock.t, node.children[1]?.textContent ?? node.textContent, node.dataset.combatEventId ?? null,
    node.dataset.combatSegments ?? null]);
  nodes['#damageFloatLayer'].onAppend = node => {
    rows.picture.push([clock.t, node.dataset.damageText, node.dataset.damageKind, node.dataset.combatEventId, Number(node.dataset.hitIndex)]);
    rows.numbers.push({ at: clock.t, ...node.dataset, color: node.style.color });
  };
  nodes['#eyeDamageLayer'].onAppend = node => rows.eyeNumbers.push({ at: clock.t, ...node.dataset, color: node.style.color });
  const eye = { isOpen: () => eyeOpen, damageLayer: () => nodes['#eyeDamageLayer'], projectDamage: () => ({ x: 120, y: 80 }) };
  const sources = [];
  class Source {
    listeners = new Map(); readyState = 1;
    constructor(url) { this.url = url; sources.push(this); }
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    emit(type, data) { this.listeners.get(type)?.({ data: JSON.stringify(data) }); }
    close() { this.readyState = 2; }
  }
  const audioContext = { state: context, currentTime: 0, destination: {},
    createBufferSource: () => ({ connect() {}, start() {}, set onended(fn) {} }), createGain: () => ({ gain: {}, connect() {}, disconnect() {} }),
    decodeAudioData: async () => ({ duration: 0.2 }) };
  const document = { hidden: false, createElement: () => new Node(), documentElement: { dataset: {} },
    dispatchEvent(event) { if (event.type === 'ro-combat-sound') (event.detail.requested ? rows.sound : rows.started).push(event.detail); } };
  const c = vm.createContext({ console, createCombatLog, combatEventLine, URLSearchParams, Date, Promise, Map, Set, Number, JSON, Math,
    EventSource: Source, document, setTimeout: () => 0, clearTimeout() {}, AbortController, TextDecoder,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init.detail; } },
    performance: { now: () => clock.t }, $: key => nodes[key], playerWebObservability: { record() {} },
    requestAnimationFrame: callback => clock.frames.push(callback),
    __audio: combatAudioModule, __profile: combatProfileModule, __damageFx: damageFxModule, __lookAsset: lookAssets.lookAsset, __context: audioContext,
    __look: look, __rows: rows, __eye: eye, sessionStorage: { getItem: () => null, setItem() {} } });
  loadDashboardCore({files: ['state-delta'], autoRequires: false, context: c});
  vm.runInContext(read('ops/ro-stack/dashboard/native-log-presentation.js'), c);
  const start = app.indexOf('const nativeLogPresentationState =');
  const presentation = app.slice(start, app.indexOf('function shouldRenderPlayerLog(', start))
    .replace("import('/combat-log-push.mjs?v=g285-v1')", 'Promise.resolve({ createCombatLog, combatEventLine })');
  const cueStart = app.indexOf('// G8L-211 odin-audio W4: the sound exit');
  const cueWiring = app.slice(cueStart, app.indexOf('\n}', app.indexOf('function presentCombatCue(', cueStart)) + 2)
    .replace("import('/combat-audio.mjs?v=g211-odin-own-skill-w5')", 'Promise.resolve(__audio)')
    .replace("import('/combat-act-profile.mjs?v=g211-odin-audio-w4')", 'Promise.resolve(__profile)')
    .replace("import('/damage-fx-view.mjs')", 'Promise.resolve(__damageFx)')
    .replace('void startCombatCues();', 'this.started = startCombatCues();');
  assert.ok(cueStart > 0 && cueWiring.includes('function presentCombatCue('), 'W4 wiring block');
  vm.runInContext(`
    const window = globalThis, authenticated = true, eventLines = [], nativeCombatEventIds = new Set();
    window.roAssetResolver = { lookAsset: __lookAsset };
    let nativeLogCharacterId = ${CID}, nativeLogGeneration = 1, nativeLogMap = 'prt_fild08', nativeLogGroup = '';
    let nativeLogSyncedAt = 0, nativeLogOccurredAt = 0, eventCursor = null, gameplayLogCursor = null;
    let gameplayStatusKey = null, nativeCombatEventId = '0', lastEventAt = 0, eventPollFailures = 0;
    const eventClass = () => '', localize = x => x, mapDisplayName = x => x;
    const playInterfaceEventSound = () => {}, presentCombatEvent = () => { __rows.untimedFloats++; };
    const monsterDisplayName = (name, id) => (${JSON.stringify(NAMES)})[id] ?? '', localizedItemDisplayName = () => '道具';
    const audioPrefs = { soundEnabled: true, muted: false, soundVolume: 100, masterVolume: 100, damageFloatsEnabled: true };
    const masterGain = () => 1, officialCombatSoundRoot = '/ro/client/sfx/official';
    let combatAudioContext = __context, damageFloatSequence = 0;
    const damageAccumulation = new Map();
    const gameEntryBootstrap = { character: { accountId: ${SELF}, charId: ${CID} } }, lastState = { character: { charId: ${CID}, look: __look } };
    const readClassicAsset = async url => { __rows.urls.push(url); return { arrayBuffer: async () => new ArrayBuffer(4) }; };
    const decorateOfficialDamage = () => {}, applyDamageFloatMotion = () => ({});
    ${presentation}
    ${extract('shouldRenderPlayerLog')}
    ${extract('damageEvent')}
    ${extract('reportCombatSound')}
    ${extract('createDamageFloat')}
    ${extract('renderEventDelta')}
    ${cueWiring}
    odinDamageView = __eye;
    let stateStream = null, stateStreamInterest = null, stateStreamSeenAt = 0;
    let inventoryLoading = false, pushApplyFailed = false, taken = false;
    const stateStreamSession = { isTaken: () => taken, connect: () => ({ token: 'page.a', resume: false }) };
    const stateStreamWaiting = { expireIfDue: () => false, waiting: () => true };
    const stateStreamResubscribe = { waiting: () => false };
    const connectionLock = { isLocked: () => false, isExpired: () => false };
    const stateDeltaClient = { lastId: () => null, lastCid: () => null, handle() { throw Error('combat must bypass state delta client'); } };
    const currentWebInterest = () => 'combat', webViewerId = 'fixture';
    const ObservationInterest = { NO_WEB: 'none' }, setInventoryLoading = () => {};
    ${extract('closeStateStream')}
    ${extract('closeStateStreamTemporarily')}
    ${extract('openStateStream')}
    openStateStream();
  `, c);
  const settle = async () => { await vm.runInContext('combatLogReady', c); for (let i = 0; i < 4; i++) await Promise.resolve(); };
  async function advance(to) {
    while (clock.t < to) {
      clock.t += 1;
      if (clock.hidden.some(([from, end]) => clock.t >= from && clock.t < end)) continue;
      const due = clock.frames.splice(0);
      for (const callback of due) callback(clock.t);
    }
    await settle();
  }
  // A frame flushed at server time ts reaches the page lag ms later.
  async function arrive(ts, frame, lag = 40) {
    await advance(ts + lag);
    sources[0].emit('combat', frame);
    await settle();
  }
  // Q3: with the eye open a number is a quad in the eye's GL scene, not an element appended to its layer. What onAppend recorded
  // for an element is recorded here when the cue that made the number returns: the view's own eyeStats(), in the dataset's fields.
  async function ready() {
    await vm.runInContext('started', c);
    const view = vm.runInContext('combatCueSinks', c).damage, onCue = view.onCue;
    const listed = () => eyeNumberNodes(view, { frame: () => [] }).map(node => JSON.stringify(node.dataset));
    view.onCue = cue => {
      const before = listed();
      onCue(cue);
      for (const entry of listed()) {
        const known = before.indexOf(entry);
        if (known >= 0) before.splice(known, 1); else rows.eyeNumbers.push({ at: clock.t, ...JSON.parse(entry) });
      }
    };
  }
  return { clock, rows, arrive, advance, settle, ready,
    openEye(value) { eyeOpen = value; }, eyeLayer: nodes['#eyeDamageLayer'] };
}

// Run frames through the page and return the rows relative to T0 of the first event (offset = smallest lag seen).
async function run(frames, options = {}) {
  cs = 0;
  const p = page(options);
  await p.ready();
  await p.arrive(A + 100, base({ ts: A + 100 }), options.openingLag ?? 20);
  for (const [ts, frame, lag] of frames) await p.arrive(ts, frame, lag);
  await p.advance(p.clock.t + 6000);
  for (let i = 0; i < 8; i++) await Promise.resolve();
  return p;
}
test('S13 public combat entry: ty13, MISS, Lucky, incoming red and signed skill levels', async t => {
  const scenarios = [
    ['critical13', { ty: 13, div: 2, dmg: 101 }, [['50', 'critical'], ['50', 'combo'], ['50', 'critical'], ['101', 'combo']]],
    ['miss', { dmg: 0 }, [['MISS', 'miss']]],
    ['lucky', { dmg: 0, ty: 11 }, [['LUCKY', 'lucky']]],
    ['incoming', { s: MOB, t: SELF, sk: 'mob', tk: 'pc', sc: PORING, tc: 0, dmg: 8 }, [['8', 'enemy']]],
    ['signed-1', { skl: 19, lv: -1, dmg: 30 }, [['30', 'damage']]],
    ['signed-2', { skl: 19, lv: -2, dmg: 31 }, [['31', 'damage']]],
  ];
  for (const [name, facts, want] of scenarios) await t.test(name, async () => {
    const at = A + 1000;
    const p = await run([[at + 40, events([act(at, facts, { source: facts.skl ? 'rathena.clif.skill_damage' : 'rathena.clif.damage' })])]]);
    const got = p.rows.numbers.map(n => [n.damageText, n.damageType]);
    console.log('NUMBER_FIXTURE', name, JSON.stringify(p.rows.numbers.map(n => [n.at - T0of(at, 20), n.damageText, n.damageType ?? n.damageKind, n.damageEntity ?? null])));
    assert.deepEqual(got, want, name);
    if (name === 'miss') { assert.equal(p.rows.numbers[0].damageEntity, String(SELF)); assert.equal(p.rows.numbers[0].damageFallback, undefined, 'G1: drawn from the msg.spr #0 frame, no text fallback'); }
    if (name === 'lucky') assert.equal(p.rows.numbers[0].damageEntity, String(MOB));
    if (name === 'incoming') assert.equal(p.rows.numbers[0].color, 'rgb(255,0,0)');
  });
});
test('S13 public combat entry: opening and closing eye routes each cue to exactly one layer', async t => {
  t.after(() => { cs = 0; }); // restore the shared frame fixture cursor for the existing W4 cases
  for (const eyeOpen of [false, true]) await t.test(eyeOpen ? 'open then closed' : 'closed then open', async () => {
    cs = 0;
    const p = page({ eyeOpen }), at = A + 1000;
    await p.ready();
    await p.arrive(A + 100, base({ ts: A + 100 }), 20);
    await p.arrive(at + 40, events([act(at, { dmg: 77 })]));
    await p.advance(T0of(at, 20) + 500);
    p.openEye(!eyeOpen);
    await p.arrive(at + 3040, events([act(at + 3000, { dmg: 88 })]));
    await p.advance(T0of(at + 3000, 20) + 500);
    const observed = numbers => numbers.map(n => [n.at - T0of(at, 20), n.damageText, n.damageType, n.damageEntity, n.damageLayer]);
    assert.deepEqual(observed(p.rows.numbers),
      [[eyeOpen ? 3500 : 500, eyeOpen ? '88' : '77', 'damage', String(MOB), 'log']], 'closed eye draws only LOG numbers');
    assert.deepEqual(observed(p.rows.eyeNumbers),
      [[eyeOpen ? 500 : 3500, eyeOpen ? '77' : '88', 'damage', String(MOB), 'eye']], 'open eye draws only scene numbers');
    assert.equal(p.rows.numbers.length + p.rows.eyeNumbers.length, 2, 'two hit cues never draw twice');
    assert.equal(p.rows.untimedFloats, 0, 'LOG text never creates an extra number');
  });
});
const T0of = (atMs, offset) => atMs + offset + PLAY_DELAY;
const sorted = rows => [...rows].sort((a, b) => a[0] - b[0] || String(a[1]).localeCompare(String(b[1])));
const at0 = (T0, rows) => rows.map(([ms, ...rest]) => [T0 + ms, ...rest]);

test('C1 thief short sword: swing attack_short_sword from the body ACT frame, hit _hit_sword at +amo, LOG with the number, no fist', async () => {
  const at = A + 1000, offset = 20; // opening frame: ts A+100 arrived at A+120
  const p = await run([[at + 50, events([act(at, { amo: 500, dmg: 77 })])]]);
  const T0 = T0of(at, offset), want = ownAttack({ amo: 500, dmg: 77 });
  assert.deepEqual(sorted(p.rows.sound.map(s => [s.whenMs, s.key])), sorted(at0(T0, want.sounds)));
  assert.deepEqual(p.rows.log.filter(r => r[2]).map(r => [r[0] - T0, r[1], r[3]]), [[want.log[0], want.log[1], '1']]);
  assert.deepEqual(p.rows.picture.map(r => [r[0] - T0, r[1], r[2]]), want.hits.map(([ms, d]) => [ms, String(d), 'segment']));
  assert.ok(want.sounds.some(([, file]) => file === 'attack_short_sword.wav'), 'the expectation itself carries the body ACT swing');
  assert.ok(!p.rows.sound.some(s => /fist/i.test(s.key)), 'never a fist file');
  assert.equal(p.rows.untimedFloats, 0, 'no number is re-parsed from the LOG text');
  // C8: the fixture server clock is a year behind this page's Date.now(); the corrected clock still calls the row live.
  assert.deepEqual(p.rows.log.filter(r => !r[2]).map(r => r[1]), ['戰鬥紀錄 · prt_fild08']);
  // Each (eventId, cueIndex) reaches the audio exit once; files load from the official folder in lower case.
  const keys = p.rows.sound.map(s => `${s.combatEventId}#${s.cueIndex}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(p.rows.urls.includes('/ro/client/sfx/official/attack_short_sword.wav'));
  assert.deepEqual(p.rows.started.map(s => s.key).sort(), p.rows.sound.map(s => s.key).sort(), 'every requested sound started');
});

test('C1 P1-P5: every short sword id, an unmapped second job and a missing look never produce a fist file', async () => {
  for (const weapon of [1201, 1210, 1222, 1245, 1247, 1248, 1249, 13000, 13003]) {
    const p = await run([[A + 1050, events([act(A + 1000, { dmg: 50 })])]], { look: { job: THIEF, sex: 1, weapon, shield: 0 } });
    assert.ok(p.rows.sound.some(s => s.key === '_hit_sword.wav'), `weapon ${weapon}`);
    assert.ok(!p.rows.sound.some(s => /fist/i.test(s.key)), `weapon ${weapon}: ${p.rows.sound.map(s => s.key)}`);
  }
  const assassin = await run([[A + 1050, events([act(A + 1000, { dmg: 50 })])]], { look: { job: 12, sex: 1, weapon: 1201, shield: 0 } });
  assert.deepEqual(assassin.rows.sound.map(s => s.key).filter(f => !/^poring_/.test(f)), ['_hit_sword.wav'],
    'no body ACT data for job 12 in the W3 tables: no swing, still the short sword hit');
  const missing = await run([[A + 1050, events([act(A + 1000, { dmg: 50 })])]], { look: null });
  assert.deepEqual(missing.rows.sound.map(s => s.key), ['poring_damage.wav'], 'look not arrived: no weapon sound (q5), the monster still sounds');
  assert.equal(missing.rows.log.filter(r => r[2]).length, 1, 'and the LOG row is still there');
});

test('C2 double attack: two _hit_sword 200 ms apart, numbers 50 and 50 with their sounds, one LOG row 50*2 from div', async () => {
  const at = A + 1000, offset = 20;
  const p = await run([[at + 80, events([act(at, { ty: 8, div: 2, dmg: 100, amo: 500 })])]]);
  const T0 = T0of(at, offset), want = ownAttack({ amo: 500, dmg: 100, ty: 8, div: 2 });
  assert.deepEqual(sorted(p.rows.sound.map(s => [s.whenMs, s.key])), sorted(at0(T0, want.sounds)));
  const hits = p.rows.sound.filter(s => s.key === '_hit_sword.wav').map(s => s.whenMs);
  assert.deepEqual([hits.length, hits[1] - hits[0]], [2, 200]);
  assert.deepEqual(p.rows.log.filter(r => r[2]).map(r => [r[0] - T0, r[1], r[3]]), [[500, want.log[1], '2']]);
  assert.deepEqual(p.rows.picture.filter(r => r[2] === 'segment').map(r => [r[0] - T0, r[1], r[4]]), [[500, '50', 0], [700, '50', 1]]);
  assert.deepEqual(p.rows.picture.filter(r => r[2] === 'total').map(r => [r[0] - T0, r[1]]), [[700, '100']], 'total after the last number');
  // the number and its sound are the same cue: same time, same event, same segment
  for (const [t, , , eventId, segment] of p.rows.picture.filter(r => r[2] === 'segment'))
    assert.ok(p.rows.sound.some(s => s.key === '_hit_sword.wav' && s.whenMs === t && s.combatEventId === eventId && s.hitIndex === segment));
});

test('C4 a Fabre hits the thief: its own ACT attack sound, the job hit sound and the body HURT sound; no LOG grammar', async () => {
  const at = A + 1000, offset = 20, amo = 432;
  const p = await run([[at + 40, events([act(at, { s: MOB2, t: SELF, sk: 'mob', tk: 'pc', sc: FABRE, tc: 0, amo, dmg: 8 })])]]);
  const T0 = T0of(at, offset);
  const fabre = mobMotion(mobSounds[FABRE], 'attack');
  const want = [...fabre.events.filter(e => e.file !== 'atk').map(e => [e.ms, e.file]), // a monster 'atk' has no weapon file
    [amo, JOB_HIT[THIEF]], ...bodyEvents(THIEF, 'male', ACTION.HURT * 8 + RBL.DIR).map(e => [amo + e.ms, e.file])];
  assert.deepEqual(sorted(p.rows.sound.map(s => [s.whenMs, s.key])), sorted(at0(T0, want)));
  assert.equal(p.rows.log.filter(r => r[2]).length, 0, 'monster-on-player has no LOG grammar yet (W1 REPORT §8.4)');
  // R2 D31 / F08: incoming damage now draws exactly one red number on the player at the hit cue.
  assert.equal(p.rows.picture.length, 1, 'incoming damage draws one number');
  assert.deepEqual(p.rows.numbers.map(n => [n.at - T0, n.damageText, n.damageType, n.damageEntity, n.color]),
    [[amo, '8', 'enemy', String(SELF), 'rgb(255,0,0)']]);
});

test('C5 the Poring dies with the last hit: its die ACT sound and the LOG kill row at max(kill, last hit + 200)', async () => {
  const at = A + 1000, offset = 20;
  const p = await run([[at + 60, events([act(at, { amo: 500, dmg: 77 }), kill(at + 5)])]]);
  const T0 = T0of(at, offset), K = T0of(at + 5, offset), want = ownAttack({ amo: 500, dmg: 77 });
  const sync = T0 + want.last, die = sync > K ? sync + RBL.DEATH_SYNC : K; // MapEngine/Entity.js:370-391
  const dieSounds = mobMotion(mobSounds[PORING], 'die').events.map(e => [die + e.ms, e.file]);
  assert.deepEqual(sorted(p.rows.sound.map(s => [s.whenMs, s.key])), sorted([...at0(T0, want.sounds), ...dieSounds]));
  assert.deepEqual(p.rows.log.filter(r => r[2]).map(r => [r[0] - T0, r[1]]),
    [[die - T0, `擊倒 ${NAMES[PORING]} (${MOB})`], [want.log[0], want.log[1]]].sort((a, b) => a[0] - b[0]));
});

test('facing: an entity without a known direction faces the RBL initial 4, so a Vadon hurt plays its direction-4 frame', async () => {
  const VADON = 1066, at = A + 1000, offset = 20;
  NAMES[VADON] = '跳跳蝦';
  const p = await run([[at + 50, events([act(at, { tc: VADON, amo: 500, dmg: 30 })])]]);
  const T0 = T0of(at, offset), hurt = mobMotion(mobSounds[VADON], 'hurt');
  assert.deepEqual(p.rows.sound.filter(s => s.combatEventId && !/^(?:attack_|_hit_)/.test(s.key)).map(s => [s.whenMs, s.key]),
    hurt.events.map(e => [T0 + (500 + e.ms), e.file]));
  assert.notDeepEqual(hurt.events, mobSounds[VADON].hurt.events, 'the fixture monster differs by direction');
});

test('C7 reconnect replay: the rows come back in the LOG at once, the audio exit gets nothing, no number is drawn', async () => {
  const at = A + 1000;
  cs = 0;
  const p = page();
  await p.ready();
  await p.arrive(A + 100, base({ ts: A + 100, replay: 2 }), 20);
  await p.arrive(at + 3000, events([act(at, { dmg: 77 }, { replay: true }), act(at + 400, { ty: 8, div: 2, dmg: 100 }, { replay: true })]));
  const shownAt = p.clock.t;
  await p.advance(p.clock.t + 6000);
  assert.deepEqual(p.rows.log.filter(r => r[2]).map(r => [r[0], r[1]]),
    [[shownAt, `攻擊 波利 (${MOB}) 造成 77 傷害`], [shownAt, `攻擊 波利 (${MOB}) 造成 50*2 傷害`]]);
  assert.deepEqual(p.rows.sound, []);
  assert.deepEqual(p.rows.picture, []);
  assert.deepEqual(p.rows.log.filter(r => !r[2]).map(r => r[1]), ['歷史紀錄 · prt_fild08']);
});

test('q1 COMBAT_HIT draws no LOG row, makes no sound and no number', async () => {
  const p = await run([[A + 1040, events([item(++cs, { atMs: A + 1000 })])]]);
  assert.deepEqual(p.rows.log.filter(r => r[2]), []);
  assert.deepEqual([p.rows.sound, p.rows.picture], [[], []]);
});

test('C10 + q6: two attacks 300 ms apart in one frame keep their spacing; LOG lands with the number, not on arrival', async () => {
  const at = A + 1000, offset = 20;
  const p = await run([[at + 350, events([act(at, { dmg: 10 }), act(at + 300, { dmg: 11 })])]]);
  const rows = p.rows.log.filter(r => r[2]);
  assert.deepEqual(rows.map(r => r[0] - T0of(at, offset)), [500, 800]);
  assert.ok(rows[0][0] > at + 350 + 0, 'not drawn when the frame arrived');
});

test('q2 hidden tab: a hit more than 5 s late is dropped from the audio exit, its LOG row still shows; a recent one plays', async () => {
  const at = A + 1000, offset = 20;
  cs = 0;
  const p = page();
  await p.ready();
  await p.arrive(A + 100, base({ ts: A + 100 }), 20);
  p.clock.hidden.push([at + 100, at + 7900]);
  await p.arrive(at + 40, events([act(at, { dmg: 10 })]));
  await p.arrive(at + 6600, events([act(at + 6500, { dmg: 11 })]));
  await p.advance(at + 12000);
  assert.deepEqual(p.rows.sound.map(s => [s.whenMs - T0of(at, offset), s.key]).filter(r => r[1] === '_hit_sword.wav'), [[6500 + 500, '_hit_sword.wav']]);
  assert.equal(p.rows.log.filter(r => r[2]).length, 2);
});

test('sound files load from /ro/client/sfx/official/ by lower-case name, URI-encoded (sfxpack: Korean gun files, _HIT_FIST2)', async () => {
  // RBL WeaponHitSoundTable.js: type 17 (handgun) is a CP949 name, type 12 (knuckle) is written _HIT_FIST2.wav
  for (const [weapon, url] of [[17, '/ro/client/sfx/official/_hit_%EA%B6%8C%EC%B4%9D.wav'], [12, '/ro/client/sfx/official/_hit_fist2.wav']]) {
    const p = await run([[A + 1050, events([act(A + 1000, { dmg: 50 })])]], { look: { job: 24, sex: 1, weapon, shield: 0 } });
    assert.ok(p.rows.urls.includes(url), `${weapon}: ${p.rows.urls}`);
  }
});

test('the wiring asks no Odin Eye code and the sound path never reads the LOG text', () => {
  assert.doesNotMatch(app.slice(app.indexOf('// G8L-211 odin-audio W4: the sound exit'), app.indexOf('function presentCombatCue(')), /odin-eye|OdinEye|odinEye|\.line\b|damageEvent\(/);
  assert.match(read('ops/ro-stack/dashboard/combat-log-push.mjs'), /timeline\?\.subscribe\(cue => \{\n\s+if \(cue\.kind === 'logRow'/);
});

test('generated combat ACT data is current with the W3 products', async () => {
  const { buildCombatActData, renderCombatActData, OUTPUT } = await import('./generate-combat-act-data.mjs');
  assert.equal(read(OUTPUT).replace(/\r\n/g, '\n'), renderCombatActData(buildCombatActData(read)));
});

// G8L-211 18/21: the page tells the one timeline when Legacy's screen is the scene (its EntitySound owns the ACT frame sounds) and keeps the
// own sound exit out of that era; the old output-side drop is gone, so there is one gate, not two.
test('Legacy era: timeline gets legacySound, the sound exit is not fed, no second drop in the output', () => {
  assert.match(app, /legacySound: \(\) => odinDamageView\?\.legacyActive\?\.\(\) === true/);
  assert.match(app, /if \(odinDamageView\?\.legacyActive\?\.\(\) !== true\) audio\.onCue\(next\)/);
  assert.doesNotMatch(app, /legacyActive\?\.\(\) === true\) return;/);
});
