// G8L-211 gap 15 (one-shot events and ground skills on Legacy's own screen): level up, refine, pharmacy, MVP, entering, leaving, the hero's own
// vanish and a ground skill (its builder, level and range) are fed to Legacy as the packet it would have parsed, and Legacy's own handler and
// EffectManager draw them (plan B: nothing here adds an effect type to our fx engine). Expected values are Legacy's (vendor/rbl, 00018f7):
//   0x19b NOTIFY_EFFECT -> onSpecialEffect Skill.js:63-86 (EnumEffect), 0x1f3 NOTIFY_EFFECT2 -> onEffect, 0x10c MVP -> onEntityMvpReward Entity.js:2782,
//   NEWENTRY11 -> onEntitySpam's entry effect (:225-236, EF_ENTRY2), NOTIFY_VANISH -> onEntityVanish (:293-345: EF_DEVIL on the hero, EF_TELEPORTATION2),
//   SKILL_ENTRY5 -> onSkillAppear :1524, SKILL_DISAPPEAR, NOTIFY_GROUNDSKILL -> onSkillToGround, NOTIFY_SKILL2 -> onEntityUseSkillToAttack :1660-1735.
// Native only sends fx (0x1f3), in.src, out, unit and gnd today; misc (0x19b) and mvp (0x10c) are the Native work order in the REPORT.
// Each production assertion has a mutant (a route dropped in the page, as test-g211-odin-realpage-events does): it must turn this red.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '..', 'ops/ro-stack/dashboard');
const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
try {
  const R = '/rbl';
  const load = async urls => { const out = []; for (const url of urls) out.push(await import(url)); return out; };
  const [{ default: EntityEngine }, { hooks }, { default: PACKET }, { default: EntityManager }, { default: EffectManager },
    { default: Session }, { default: Entity }, { createRblFeed }, { default: Thread }, { default: EffectConst }] = await load([R + '/Engine/MapEngine/Entity.js',
    R + '/__stubs__/Network/NetworkManager.js', R + '/__stubs__/Network/PacketStructure.js', R + '/Renderer/EntityManager.js', R + '/Renderer/EffectManager.js',
    R + '/Engine/SessionStorage.js', R + '/Renderer/Entity/Entity.js', '/odin-rbl-feed.mjs', R + '/Core/Thread.js', R + '/DB/Effects/EffectConst.js']);
  (await import('/odin-rbl-sound-guard.mjs')).installSoundGuard({ prefix: '/nowhere/' });
  Thread.init();
  // Every call EffectManager gets, by method, as Legacy's handler made it; the original still runs.
  const calls = [];
  for (const name of ['spam', 'spamSkill', 'spamSkillHit', 'spamSkillZone', 'spamSkillZoneEnd']) {
    const original = EffectManager[name];
    EffectManager[name] = function (...args) {
      calls.push([name, ...args.map(arg => (arg && typeof arg === 'object' && !Array.isArray(arg) ? { effectId: arg.effectId, ownerAID: arg.ownerAID, at: arg.position ? [arg.position[0], arg.position[1]] : undefined } : arg))]);
      return original.apply(this, args);
    };
  }
  EntityEngine();
  (await import(R + '/Engine/MapEngine/Skill.js')).default();
  Session.AID = Session.GID = 10;
  Session.Entity = new Entity();
  Session.Entity.set({ objecttype: Entity.TYPE_PC, GID: 10, job: 0, sex: 1, PosDir: [100, 100, 2], speed: 150, clevel: 7 });
  EntityManager.add(Session.Entity);
  const feed = createRblFeed({ hooks, PACKET, hasEntity: id => Boolean(EntityManager.get(id)) });
  // The handler Legacy registered for a packet name, seen by name, so a run says which of Legacy's handlers took the packet.
  const handled = [];
  for (const name of ['NOTIFY_EFFECT', 'NOTIFY_EFFECT2', 'MVP', 'SKILL_ENTRY5', 'SKILL_DISAPPEAR', 'NOTIFY_GROUNDSKILL', 'NOTIFY_SKILL2', 'NOTIFY_VANISH', 'NOTIFY_NEWENTRY11', 'NOTIFY_STANDENTRY11']) {
    const key = PACKET.ZC[name], handler = hooks.get(key);
    hooks.set(key, function (pkt) { handled.push([name, handler.name]); return handler(pkt); });
  }
  const ev = (e, rest) => feed.feed({ e, at: 1, ...rest });
  const step = (label, fn) => { const from = calls.length, hFrom = handled.length; const fed = fn(); return { label, fed, calls: calls.slice(from), handled: handled.slice(hFrom) }; };
  const dress = [0, 3, 1201, 0, 0, 2208, 0, 0, 0, 0, 1, 0];
  const pc = (id, src) => ({ id, kd: 'pc', cls: 0, x: 104, y: 100, dir: 2, st: 0, spd: 150, opt: 0, lv: 9, src, look: dress });
  const steps = [];
  steps.push(step('base level up', () => ev('misc', { id: 10, ty: 0 })));
  steps.push(step('job level up', () => ev('misc', { id: 10, ty: 1 })));
  steps.push(step('refine ok', () => ev('misc', { id: 10, ty: 3 })));
  steps.push(step('refine fail', () => ev('misc', { id: 10, ty: 2 })));
  steps.push(step('pharmacy ok', () => ev('misc', { id: 10, ty: 5 })));
  steps.push(step('fx id', () => ev('fx', { id: 10, ef: 371 })));
  steps.push(step('mvp', () => ev('mvp', { id: 10 })));
  steps.push(step('enter, spawn', () => ev('in', pc(40, 'spawn'))));
  steps.push(step('enter, already there', () => ev('in', pc(41, 'sight'))));
  steps.push(step('leave, teleport', () => ev('out', { id: 40, why: 3 })));
  steps.push(step('leave, out of sight', () => ev('out', { id: 41, why: 0 })));
  ev('in', { id: 20, kd: 'mob', cls: 1002, x: 102, y: 101, dir: 2, st: 0, spd: 150, opt: 0, lv: 7, src: 'sight' });
  steps.push(step('ground unit', () => ev('unit', { id: 30, src: 10, x: 102, y: 101, kind: 126, range: 3, lv: 2 })));
  steps.push(step('ground unit gone', () => ev('unitdel', { id: 30 })));
  steps.push(step('ground skill', () => ev('gnd', { s: 10, sk: 83, lv: 5, x: 103, y: 102 })));
  // A skill whose total damage is 1 over 3 hits: each hit is 1/3, Legacy spams one hit effect per hit (the total decides, nothing is rounded to 0).
  steps.push(step('skill hit, small damage', () => ev('skl', { s: 10, t: 20, sk: 19, lv: 1, amo: 400, dmo: 300, dmg: 1, div: 3, ty: 8 })));
  steps.push(step('hero vanish', () => ev('out', { id: 10, why: 1 })));
  window.__out = { steps, EF: { ANGEL: EffectConst.EF_ANGEL, JOBLVUP: EffectConst.EF_JOBLVUP, REFINEOK: EffectConst.EF_REFINEOK, REFINEFAIL: EffectConst.EF_REFINEFAIL,
    PHARMACY_OK: EffectConst.EF_PHARMACY_OK, MVP: EffectConst.EF_MVP, ENTRY2: EffectConst.EF_ENTRY2, TELEPORTATION2: EffectConst.EF_TELEPORTATION2, DEVIL: EffectConst.EF_DEVIL },
    diagnostics: feed.diagnostics() };
} catch (error) { window.__out = { error: String(error?.stack ?? error) }; }
</script>`;

// [name, anchor in odin-rbl-feed.mjs, replacement, the step that must go red]
const MUTANTS = [
  ['misc route dropped', 'misc: event => event.ty === 1 ? null : [', 'misc: event => null && [', 'base level up'],
  ['the job level up effect comes back', 'misc: event => event.ty === 1 ? null : [', 'misc: event => [', 'job level up'],
  ['mvp route dropped', 'mvp: event => [', 'mvp: event => null && [', 'mvp'],
  ['spawn sent as an old entry', "event.src === 'spawn' ? NEW_ENTRY", "false ? NEW_ENTRY", 'enter, spawn'],
  ['ground unit dropped', 'unit: event => [', 'unit: event => null && [', 'ground unit'],
  ['ground unit without its builder', 'creatorAID: event.src,', 'creatorAID: 0,', 'ground unit'],
  ['ground unit without its range', 'range: event.range,', 'range: 0,', 'ground unit'],
  ['ground unit without its level', 'range: event.range, level: event.lv }', 'range: event.range, level: 0 }', 'ground unit'],
  ['vanish type lost', "NOTIFY_VANISH', { GID: event.id, type: event.why }", "NOTIFY_VANISH', { GID: event.id, type: 0 }", 'leave, teleport'],
];

let server, browser;
before(async () => {
  server = createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const own = url === '/odin-rbl-feed.mjs' || url === '/odin-rbl-sound-guard.mjs';
    const file = own ? join(DASH, url) : url.startsWith('/rbl/') ? join(DASH, 'vendor', url) : null;
    if (!file || !/\.m?js$/.test(file) || !file.startsWith(join(DASH, own ? '' : 'vendor/rbl'))) { res.writeHead(404); res.end(); return; }
    try { const body = readFileSync(file); res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  browser = await chromium.launch({ headless: true });
}, { timeout: 120000 });
after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });

async function run(mutant = null) {
  const page = await browser.newPage();
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    if (mutant) {
      const source = readFileSync(join(DASH, 'odin-rbl-feed.mjs'), 'utf8');
      assert.equal(source.split(mutant[1]).length, 2, `${mutant[0]}: anchor appears once`);
      await page.route('**/odin-rbl-feed.mjs', route => route.fulfill({ contentType: 'text/javascript', body: source.replace(mutant[1], mutant[2]) }));
    }
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const out = await (await page.waitForFunction(() => window.__out, null, { timeout: 60000 })).jsonValue();
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(errors, [], 'no page error');
    return out;
  } finally { await page.close(); }
}

// The production assertions, one per step, each throwing on its own so a mutant names the step it turns red.
function check(out) {
  const by = Object.fromEntries(out.steps.map(s => [s.label, s]));
  const spams = (step, id) => step.calls.filter(c => c[0] === 'spam' && c[1].effectId === id).map(c => c[1].ownerAID);
  const EF = out.EF;
  const level = (label, effect, handler) => {
    assert.equal(by[label].fed, true, `${label}: fed`);
    assert.deepEqual(by[label].handled, [[handler[0], handler[1]]], `${label}: Legacy's own handler took it`);
    assert.deepEqual(spams(by[label], effect), [10], `${label}: EffectManager.spam got effect ${effect} on the hero`);
  };
  level('base level up', EF.ANGEL, ['NOTIFY_EFFECT', 'onSpecialEffect']);
  assert.deepEqual(spams(by['job level up'], EF.JOBLVUP), [], 'job level up shows nothing (12/24: players do not see job levels)');
  level('refine ok', EF.REFINEOK, ['NOTIFY_EFFECT', 'onSpecialEffect']);
  level('refine fail', EF.REFINEFAIL, ['NOTIFY_EFFECT', 'onSpecialEffect']);
  level('pharmacy ok', EF.PHARMACY_OK, ['NOTIFY_EFFECT', 'onSpecialEffect']);
  level('fx id', 371, ['NOTIFY_EFFECT2', 'onEffect']);
  level('mvp', EF.MVP, ['MVP', 'onEntityMvpReward']);
  // Entering: only a spawn (NEWENTRY) gets the entry effect, on the character (Entity.js:225-236).
  assert.deepEqual(by['enter, spawn'].handled.map(h => h[0]), ['NOTIFY_NEWENTRY11'], 'a spawn is a NEWENTRY packet');
  assert.deepEqual(spams(by['enter, spawn'], EF.ENTRY2), [40], 'the spawn gets EF_ENTRY2');
  assert.deepEqual(by['enter, already there'].handled.map(h => h[0]), ['NOTIFY_STANDENTRY11']);
  assert.deepEqual(spams(by['enter, already there'], EF.ENTRY2), [], 'a character already in sight gets no entry effect');
  // Leaving: a teleport shows the teleport effect where it stood (Entity.js:313-325), leaving the view does not.
  assert.deepEqual(by['leave, teleport'].calls.filter(c => c[0] === 'spam' && c[1].effectId === EF.TELEPORTATION2).map(c => c[1].at), [[104, 100]], 'teleport effect at its cell');
  assert.deepEqual(by['leave, out of sight'].calls.filter(c => c[0] === 'spam').map(c => c[1].effectId), [], 'out of sight: no effect');
  // The hero's own vanish, whatever the type (Entity.js:296-304).
  assert.deepEqual(spams(by['hero vanish'], EF.DEVIL), [10], 'EF_DEVIL (372) on the hero');
  // A ground unit: builder, level and range reach EffectManager.spamSkillZone (job, x, y, AID, creatorAID, level, range), and its end the zone's end.
  assert.deepEqual(by['ground unit'].handled, [['SKILL_ENTRY5', 'onSkillAppear']]);
  assert.deepEqual(by['ground unit'].calls.filter(c => c[0] === 'spamSkillZone'), [['spamSkillZone', 126, 102, 101, 30, 10, 2, 3]], 'unit kind, cell, id, builder, level, range');
  assert.deepEqual(by['ground unit gone'].calls.filter(c => c[0] === 'spamSkillZoneEnd'), [['spamSkillZoneEnd', 30]]);
  // A ground skill cast: SKID, caster, cell and level (Skill.js onSkillToGround).
  assert.deepEqual(by['ground skill'].handled, [['NOTIFY_GROUNDSKILL', 'onSkillToGround']]);
  assert.deepEqual(by['ground skill'].calls.filter(c => c[0] === 'spamSkill').map(c => [c[1], c[2], c[3], c[6]]), [[83, 10, [103, 102, c0z(by['ground skill'])], 5]]);
  // Nothing is rounded away: damage 1 in 3 hits is one hit effect each (Entity.js:1673-1683 gates on the total).
  assert.equal(by['skill hit, small damage'].calls.filter(c => c[0] === 'spamSkillHit').length, 3, 'one hit effect per hit although each hit is 1/3');
}
// The cell height is Legacy's own number (Altitude, none loaded here): read from the call instead of assumed.
function c0z(step) { return step.calls.find(c => c[0] === 'spamSkill')[3][2]; }

test('browser: one-shot events and ground skills go through Legacy own handlers and EffectManager', { timeout: 180000 }, async () => {
  const out = await run();
  check(out);
  assert.equal(out.diagnostics.unhooked, 0, 'every packet had a Legacy handler');
});

test('mutants: a dropped or emptied route turns the production assertions red', { timeout: 600000 }, async () => {
  for (const mutant of MUTANTS) {
    const out = await run(mutant);
    assert.throws(() => check(out), error => error instanceof assert.AssertionError, `${mutant[0]} must be caught by an assertion`);
    if (process.env.ODIN_TEST_SHOW_MUTANTS) { try { check(out); } catch (error) { console.log(mutant[0], '=>', String(error.message).split(/\r?\n/)[0]); } }
  }
});

// The effects Legacy's handlers ask for are in the private asset record (generate-odin-rbl-assets ONE_SHOT_EFFECTS; the pack has no row for them).
test('assets: the refine and pharmacy effects, which Legacy plays for a level-up-like one-shot, are in the record', () => {
  const record = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'docs/project-control/odin-rbl-v1-private-assets.json'), 'utf8'));
  const keys = new Set(record.files.map(file => file.key));
  for (const name of ['bs_refinesuccess.str', 'bs_refinefailed.str', 'p_success.str', 'p_failed.str'])
    assert.ok(keys.has(`data/texture/effect/${name}`), name);
});
