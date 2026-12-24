// G8L-211 12/24 rules on the page: a level costs Zeny only, 全身 +10 is one command with nothing chosen, and a server that still asks for
// materials keeps working. Each rule is run again on a copy of the module with that one line changed, and must then fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {input, commandId} from './fixtures/refine.mjs';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const bus = {setTimeout, clearTimeout}; bus.globalThis = bus;
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: bus});
const DIR = new URL('../ops/ro-stack/dashboard/', import.meta.url);
// The module as it is, or with one line changed (a rule kept in two places: both); its own imports still come from the product folder.
async function load(file, edit = []) {
  let source = readFileSync(new URL(file, DIR), 'utf8');
  for (let i = 0; i < edit.length; i += 2) {
    const [from, to] = edit.slice(i, i + 2);
    assert.equal(source.split(from).length, 2, `mutation anchor must match once in ${file}: ${from}`); source = source.replace(from, () => to);
  }
  source = source.replace(/from\s*'(\.\/[^']+)'/g, (_m, name) => `from '${new URL(name, DIR)}'`);
  return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
}
const ONE = {costType: 0, materialItemId: 0, materialAmount: 0, zeny: 20000, chance: 6500, breakingRate: 0, downgradeAmount: 1, eligible: true, reason: '',
  blessingAllowed: false, blessingItemId: 6635, blessingAmount: 0, blessingEligible: false, blessingReason: 'REFINE_BLESSING_INVALID',
  risks: [false, true].map(useBlessing => ({useBlessing, riskKnown: !useBlessing, mayBreak: useBlessing ? null : false, mayDowngrade: useBlessing ? null : true, riskReason: ''}))};
const NOW = 1798000000000;
function fresh(change = () => {}) {
  const v = input(); v.now = NOW; v.live.zeny = 50000;
  v.row.catalog.items[0].options = []; v.row.catalog.items[0].eligible = false; v.row.catalog.items[0].reason = 'REFINE_TEN_ONLY';
  v.row.catalog.items[1].options = [structuredClone(ONE)]; v.row.catalog.items[1].currentRefine = 11; v.model.inventory[1].refine = 11;
  v.row.catalog.refineTen = {count: 1, readyAt: NOW / 1000 + 12, cooldown: 30}; change(v); return v;
}
const RECEIPT = {operation: 'REFINE_TEN', status: 'CONFIRMED', items: [[0, 1201, 4, 10]], readyAt: NOW / 1000 + 30};

const contractRules = {
  'a level that costs Zeny only is read': c => { const s = c.refineSnapshot(fresh()); assert.equal(s.consistent, true); assert.equal(s.items[1].options[0].chance, 6500); },
  'the intent says no material': c => { const s = c.refineSnapshot(fresh()); assert.equal(c.refinePayload(s, s.items[1], s.items[1].options[0], false, s.services[0], commandId).materialItemId, 0); },
  'no material but an amount is refused': c => assert.equal(c.parseRefineCatalog(fresh(v => { v.row.catalog.items[1].options[0].materialAmount = 1; }).row.catalog), null),
  'a chance that is no number is refused': c => assert.equal(c.parseRefineCatalog(fresh(v => { v.row.catalog.items[1].options[0].chance = '65'; }).row.catalog), null),
  'the cooldown is what is left by the server clock': c => assert.deepEqual(c.refineSnapshot(fresh()).refineTen, {count: 1, waitMs: 12000}),
  'a cooldown that is over is no wait': c => assert.equal(c.refineSnapshot(fresh(v => { v.row.catalog.refineTen.readyAt = 5; })).refineTen.waitMs, 0),
  'a server that still asks for materials keeps working': c => { const s = c.refineSnapshot(input()); assert.equal(s.consistent, true); assert.equal(s.refineTen, undefined); assert.equal(s.items[0].options[0].materialItemId, 1010); },
  'a receipt that raised nothing is not a success': c => { assert.ok(c.parseRefineTenReceipt(RECEIPT)); assert.equal(c.parseRefineTenReceipt({...RECEIPT, items: []}), null); },
  'a receipt that lowered something is not a success': c => assert.equal(c.parseRefineTenReceipt({...RECEIPT, items: [[0, 1201, 12, 10]]}), null),
};
const contractMutants = {
  'a level that costs Zeny only is read': ['!int(o.materialAmount,o.materialItemId ? 1 : 0)', '!int(o.materialAmount,1)'],
  'no material but an amount is refused': [' || (!o.materialItemId && o.materialAmount) ||', ' ||'],
  'a chance that is no number is refused': ["o[k]===undefined || int(o[k])", 'true'],
  'the cooldown is what is left by the server clock': ['c.refineTen.readyAt*1000-now', 'c.refineTen.readyAt*1000'],
  'a cooldown that is over is no wait': ['waitMs:Math.max(0,c.refineTen.readyAt*1000-now)', 'waitMs:c.refineTen.readyAt*1000-now'],
  'a server that still asks for materials keeps working': ['if (v.refineTen!==undefined && !(', 'if (!('],
  'a receipt that raised nothing is not a success': [' && v.items.length>0', ''],
  'a receipt that lowered something is not a success': ['i[2]<i[3]', 'true'],
};
const contract = await load('refine-contract.mjs');
for (const [name, rule] of Object.entries(contractRules)) test(name, () => rule(contract));
for (const [name, edit] of Object.entries(contractMutants)) test(`changed line is noticed: ${name}`, async () => { const c = await load('refine-contract.mjs', edit); assert.throws(() => contractRules[name](c)); });

const flush = async () => { for (let n = 0; n < 20; n++) await new Promise(resolve => setImmediate(resolve)); };
function page({RefineController}, answer, store = new Map()) {
  const posts = [], states = [], results = bus.StateDelta.createCommandBus();
  let ids = 0;
  const c = new RefineController({storage: {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k)}, results,
    newId: () => commandId.replace(/^1/, String(++ids)), update: (state, _s, detail) => states.push([state, detail]), request: async (path, options) => {
      if (path === '/api/refine') return contract.refineSnapshot(fresh());
      if (options?.method !== 'POST') return {command: answer(path.split('/').pop())};
      const body = JSON.parse(options.body); posts.push(body);
      setImmediate(() => results.deliver({command: answer(body.commandId)}));
      return {command: {commandId: body.commandId, charId: 7, action: body.action, status: 'QUEUED'}};
    }});
  return {c, posts, states, store};
}
const confirmed = commandId => ({commandId, charId: 7, action: 'refine_ten', status: 'CONFIRMED', resultingRevision: 20, receipt: RECEIPT});
const refused = commandId => ({commandId, charId: 7, action: 'refine_ten', status: 'REJECTED', reasonCode: 'REFINE_TEN_COOLDOWN'});
const sessionRules = {
  'two quick presses send one command, and nothing about the gear': async m => {
    const h = page(m, confirmed); await h.c.resume(); await Promise.all([h.c.raiseAll(), h.c.raiseAll()]); await flush();
    assert.deepEqual(h.posts.map(p => Object.keys(p).sort()), [['action', 'commandId', 'expectedRevision']]); assert.equal(h.posts[0].action, 'refine_ten');
  },
  'the result is shown once, with what was raised': async m => {
    const h = page(m, confirmed); await h.c.resume(); await h.c.raiseAll(); await flush();
    const done = h.states.filter(([state]) => state === 'CONFIRMED'); assert.equal(new Set(done.map(([, detail]) => detail.commandId)).size, 1); // the page shows a commandId once assert.deepEqual(done[0][1].items, RECEIPT.items); assert.equal(h.store.size, 0);
  },
  'a refusal is an answer: the next press sends again': async m => {
    const h = page(m, refused); await h.c.resume(); await h.c.raiseAll(); await flush();
    assert.deepEqual([h.c.state, h.c.detail], ['REJECTED', 'REFINE_TEN_COOLDOWN']); await h.c.raiseAll(); assert.equal(h.posts.length, 2); assert.notEqual(h.posts[0].commandId, h.posts[1].commandId);
  },
  'a page that comes back follows the same command and sends none': async m => {
    const store = new Map([['refine-pending-7', JSON.stringify({action: 'refine_ten', commandId, expectedRevision: 20, charId: 7, accountId: 8})]]);
    const h = page(m, confirmed, store); await h.c.resume(); await flush(); assert.equal(h.posts.length, 0); assert.equal(h.c.state, 'CONFIRMED');
  },
  'an answer with no list is not a success': async m => {
    const h = page(m, id => ({...confirmed(id), receipt: null})); await h.c.resume(); await h.c.raiseAll(); await flush(); assert.equal(h.c.state, 'UNCERTAIN');
  },
};
const sessionMutants = {
  'two quick presses send one command, and nothing about the gear': ['    if(this.busy||this.pending||!this.selection)return false;\n    this.busy=true;', '    if(!this.selection)return false;\n    this.busy=true;',
    'if(this.busy||this.pending||!this.snapshot?.consistent)return false;', ''],
  'the result is shown once, with what was raised': ["this.finish('CONFIRMED',{...c.receipt,commandId:p.commandId});return 'stop';", "this.finish('CONFIRMED',null);return 'stop';"],
  'a refusal is an answer: the next press sends again': ["if(outcome==='REJECTED'){this.finish('REJECTED',c.reasonCode);return 'stop';}", "if(outcome==='REJECTED'){this.emit('REJECTED',c.reasonCode);return 'stop';}"],
  'an answer with no list is not a success': ['if(!parseRefineTenReceipt(c.receipt))', 'if(false)'],
};
const session = await load('refine-session.mjs');
for (const [name, rule] of Object.entries(sessionRules)) test(name, () => rule(session));
for (const [name, edit] of Object.entries(sessionMutants)) test(`changed line is noticed: ${name}`, async () => { const m = await load('refine-session.mjs', edit); await assert.rejects(rule(name)(m)); });
function rule(name) { return sessionRules[name]; }

// One way to play a service's short sound (service-audio.mjs): the player's settings decide, never a film the browser muted.
async function sounds(edit, prefs) {
  const made = [];
  globalThis.Audio = class { constructor(src) { Object.assign(this, {src, plays: 0, muted: false, paused: true, currentTime: 0, volume: 1}); made.push(this); } play() { this.plays++; this.paused = false; return Promise.resolve(); } pause() { this.paused = true; } };
  globalThis.localStorage = {getItem: () => JSON.stringify(prefs), setItem() {}, removeItem() {}};
  return {m: await load('service-audio.mjs', edit), made};
}
const heard = async edit => {
  const {m, made} = await sounds(edit, {});
  m.primeServiceSounds('/ok.wav'); assert.equal(made[0].muted, true, 'started silently inside the tap'); await flush(); assert.equal(made[0].paused, true);
  m.playServiceSound('/ok.wav'); assert.equal(made.length, 1, 'the element the tap started'); assert.deepEqual([made[0].muted, made[0].paused, made[0].plays], [false, false, 2]);
};
test('the sound a tap prepared plays later, once, on the same element', () => heard());
test('changed line is noticed: the sound stays muted', () => assert.rejects(heard(['  audio.primed = true; applySoundVolume(audio, base);', '  audio.primed = true;'])));
test('changed line is noticed: another element', () => assert.rejects(heard(['  if (!shots.has(src)) shots.set', '  shots.set'])));
test('every short service sound goes through that one entry; no page asks whether its film is muted', () => {
  for (const file of ['refine-frozen-ui.mjs', 'merchant-frozen-ui.mjs']) assert.doesNotMatch(readFileSync(new URL(file, DIR), 'utf8'), /new Audio\(|video\.muted/, file);
});
