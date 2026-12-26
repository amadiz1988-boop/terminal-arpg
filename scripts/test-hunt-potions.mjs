// G8L-211 the three endless potions on the hunt settings page. Numbers and words: user 12/25 (DECISIONS.md) and the approved
// pictures 設定-1/2/3; F = (level-66)*10, brave 2F, red F, blue F (Native potion.hpp potion_price pushes them).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { defaultCanonicalConfig, validateHuntSafety, HUNT_SAFETY_DEFAULTS } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { huntSafetyPayload } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';
import * as model from '../ops/ro-stack/dashboard/hunt-settings-model.mjs';

const NOW = 1_800_000_000, all = { brave: true, red: true, blue: true };
const safety = (potions) => ({ ...HUNT_SAFETY_DEFAULTS, buffItems: [], deathGuard: null, ...(potions === undefined ? {} : { potions }) });
const good = { ...all, redBelowPercent: 70 };

test('stored setting: all four or refused; absent = the old rules', () => {
  assert.equal(validateHuntSafety(safety()), true);
  for (const at of [1, 70, 100]) assert.equal(validateHuntSafety(safety({ ...good, redBelowPercent: at })), true);
  for (const bad of [null, [], {}, all, { ...good, x: 1 }, { ...good, red: 1 }, { ...good, brave: 'on' }, { ...good, blue: null },
    { ...good, redBelowPercent: 0 }, { ...good, redBelowPercent: 101 }, { ...good, redBelowPercent: 1.5 }])
    assert.equal(validateHuntSafety(safety(bad)), false, JSON.stringify(bad));
});

function checkModel(m) {
  const config = defaultCanonicalConfig(0);
  // Old rules, the same reading as Native persistent_potion_from_old_rules: all on; red off only for who listed HP potions and bought none.
  const redOf = (rules, weights) => { const c = defaultCanonicalConfig(0); c.supply.services.buy.rules = rules; delete c.supply.potionWeights;
    if (weights) c.supply.potionWeights = { rules: weights }; const { brave, red, blue } = m.viewFromConfig(c).combat.potions; assert.ok(brave && blue); return red; };
  const row = (item, more = {}) => ({ item: String(item), minAmount: 1, maxAmount: 50, ...more });
  assert.deepEqual([redOf([]), redOf([row(645)]), redOf([row(501)]), redOf([row(501, { disabled: true })]), redOf([row(501, { disabled: true }), row(504)])], [true, true, true, false, true]);
  assert.deepEqual([redOf([row(501)], [{ itemId: 501, weightPercent: 0 }]), redOf([row(501)], [{ itemId: 501, weightPercent: 5 }]), redOf([row(501)], [{ itemId: 502, weightPercent: 5 }])], [false, true, false]);
  const view = m.viewFromConfig(config);
  Object.assign(view.combat, { potionHp: 45, potions: { brave: false, red: true, blue: true } });
  // Switched off in Native: nothing new is written, and what was written stays.
  assert.equal(Object.hasOwn(m.applyViewToConfig(config, view, { huntSafety: true }).config.combat.huntSafety, 'potions'), false);
  const saved = m.applyViewToConfig(config, view, { huntSafety: true, potions: true }).config;
  assert.deepEqual(saved.combat.huntSafety.potions, { brave: false, red: true, blue: true, redBelowPercent: 45 });
  assert.equal(validateHuntSafety(saved.combat.huntSafety), true);
  const again = m.viewFromConfig(saved);
  assert.deepEqual([again.combat.potions, again.combat.potionHp], [{ brave: false, red: true, blue: true }, 45]);
  assert.deepEqual(m.applyViewToConfig(saved, again, { huntSafety: true }).config.combat.huntSafety.potions, saved.combat.huntSafety.potions);

  const at = (level, extra = {}) => { const f = Math.max(0, level - 66) * 10; return { price: [2 * f, f, f], until: [0, 0], red: 100, ...extra }; };
  const says = (push, on, zeny) => m.potionCopy(push, on, zeny, NOW);
  let copy = says(at(66), all, 0);
  assert.deepEqual(copy.lines, { brave: '免費', red: '免費・喝不完', blue: '免費' });
  assert.match(copy.summary, /三瓶都開著.*66 級以下<b>免費/); assert.equal(copy.showLeft, false); assert.match(copy.note, /67 級起才開始收費/);
  copy = says(at(67), all, 1e6);
  assert.deepEqual(copy.lines, { brave: '每 30 分鐘 20 Zeny・每小時 40', red: '一瓶 10 Zeny', blue: '每 30 分鐘 10 Zeny・每小時 20' });
  copy = says(at(99, { red: 37 }), all, 1e6);
  assert.deepEqual(copy.lines, { brave: '每 30 分鐘 660 Zeny・每小時 1,320', red: '一瓶 330 Zeny', blue: '每 30 分鐘 330 Zeny・每小時 660' });
  assert.equal(copy.summary, '勇敢、藍色每小時 <b>1,980</b> Zeny・紅色喝多少算多少'); assert.equal(copy.left, 37); assert.equal(copy.showLeft, true);
  assert.equal(says(at(99), { ...all, blue: false, red: false }, 1e6).summary, '勇敢每小時 <b>1,320</b> Zeny');
  assert.equal(says(at(99), { brave: false, red: false, blue: false }, 1e6).summary, '藥水都關著');
  // Out of money: what is paid runs on, what is not says how much is missing; exactly enough is enough.
  copy = says(at(99, { until: [0, NOW + 601], red: 5 }), all, 100);
  assert.deepEqual(copy.lines, { brave: '已停・差 560 Zeny', red: '一瓶 330 Zeny', blue: '還有 11 分鐘' }); assert.match(copy.summary, /Zeny 不夠.*掛機繼續/);
  assert.equal(says(at(99, { red: 0 }), all, 329).lines.red, '已停・差 1 Zeny');
  assert.equal(says(at(99, { red: 0 }), all, 330).lines.red, '一瓶 330 Zeny');
  assert.equal(says(at(99), { ...all, brave: false }, 0).lines.brave, '每 30 分鐘 660 Zeny・每小時 1,320', 'an off potion is not "stopped"');
  assert.doesNotMatch(says(at(99), all, NaN).summary, /不夠/, 'Zeny not known yet is not "no Zeny"');
}
test('settings round trip, prices at 66/67/99, no Zeny', () => checkModel(model));

test('blue: the rate of this character as Native pushes it; none pushed = in general', () => {
  const says = (blue) => model.potionCopy({ price: [0, 0, 0], until: [0, 0], red: 100, ...(blue ? { blue } : {}) }, all, 0, NOW).blueEffect;
  assert.deepEqual([201, 250, 299, 300].map((blue) => says(blue).match(/變 ([\d.]+) 倍/)[1]), ['2.01', '2.5', '2.99', '3']);
  assert.equal(says(), '魔力恢復變快，智力越高越快（2～3 倍）');
});

test('mutants of the model are caught', async () => {
  const url = new URL('../ops/ro-stack/dashboard/hunt-settings-model.mjs', import.meta.url);
  checkModel(model);
  const source = readFileSync(url, 'utf8').replaceAll("from './", "from '" + new URL('.', url).href);
  for (const [from, to] of [["zeny < price[key]", "zeny <= price[key]"], ["left > 0 : until", "left >= 0 : until"], ["until[key] > now", "until[key] < now"],
    ["price[key] * 2, 0", "price[key], 0"], ["if (potions) combat", "if (true) combat"], ["redBelowPercent: hp }", "redBelowPercent: 70 }"],
    ["else if (config.combat?.huntSafety?.potions)", "else if (false)"], ["on[key] && short(key) && !works", "short(key) && !works"], ["view.combat.potions = { brave, red, blue };", ""],
    ["!healRows.length || ", ""], ["healRows.some(bought)", "true"], ["row.disabled !== true && Number", "Number"], ["w.weightPercent > 0", "true"]]) {
    assert.equal(source.split(from).length, 2, 'one place: ' + from);
    const mutant = await import('data:text/javascript;base64,' + Buffer.from(source.replace(from, () => to)).toString('base64'));
    assert.throws(() => checkModel(mutant), undefined, 'survived: ' + from);
  }
});

test('start_farm carries the choice', () => {
  const config = defaultCanonicalConfig(0);
  config.combat.huntSafety = safety(good);
  assert.deepEqual(huntSafetyPayload(config).potions, good);
  config.combat.huntSafety = safety();
  assert.equal(Object.hasOwn(huntSafetyPayload(config), 'potions'), false);
});

test('the page: old until Native pushes the potions, new from that push on, back with the switch off', async () => {
  class Element extends EventTarget {
    dataset = {}; innerHTML = ''; querySelectorAll() { return []; } querySelector() { return null; } remove() {} append() {}
    closest() { return this; }
  }
  const window = globalThis.window = new EventTarget();
  Object.assign(globalThis, { document: { createElement: () => new Element(), body: { append() {} } }, CommandTracking: { readClassicAsset: async () => ({ jobs: {} }) } });
  await import('../ops/ro-stack/dashboard/hunt-settings.js');
  const scope = new AbortController(), root = new Element(), context = { characterId: 7, classId: 0, potion: null, zeny: 1e6 };
  let sent = null;
  const config = defaultCanonicalConfig();
  const execution = { editable: true, capabilities: { 'supply.weightTriggerPercent': 'SUPPORTED', 'combat.huntSafety': 'SUPPORTED' } };
  await window.GhostIslandHuntSettings.mount(root, { scope: { signal: scope.signal }, getContext: () => context,
    adapter: { getConfig: async () => ({ config, execution }), putConfig: async (body) => { sent = body.config; return { config: body.config, execution }; } } });
  const push = (potion) => { context.potion = potion; window.GhostIslandHuntSettings.potions(root); };
  assert.match(root.innerHTML, /藥水使用順序/); assert.match(root.innerHTML, /輔助藥水/); assert.match(root.innerHTML, />補給</); assert.doesNotMatch(root.innerHTML, /勇敢藥水/);
  push({ price: [0, 0, 0], until: [0, 0], red: 100 });
  assert.match(root.innerHTML, /免費・喝不完/); assert.doesNotMatch(root.innerHTML, /這瓶還剩/);
  push({ price: [660, 330, 330], until: [0, 0], red: 64, blue: 250 });
  for (const text of ['魔力恢復變 2.5 倍，智力越高越快', '藥水・永遠帶在身上', '勇敢藥水', '紅色藥水', '藍色藥水', '每 30 分鐘 660 Zeny・每小時 1,320', '這瓶還剩 <span data-potion-left>64', '>存倉<']) assert.ok(root.innerHTML.includes(text), text);
  assert.doesNotMatch(root.innerHTML, /藥水使用順序|輔助藥水/);
  // A click on a switch and 儲存 sends the new block.
  const act = (type, target) => { const event = new Event(type); Object.defineProperty(event, 'target', { value: target }); root.dispatchEvent(event); };
  act('change', { type: 'checkbox', checked: false, dataset: { k: 'combat.potions.blue' } });
  const save = { dataset: { save: '' }, disabled: false, matches: () => false }; save.closest = () => save;
  act('click', save);
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(sent.combat.huntSafety.potions.blue, false); assert.equal(sent.combat.huntSafety.potions.brave, true);
  const tab = { dataset: { tab: 'supply' }, matches: () => false }; tab.closest = () => tab; act('click', tab);
  assert.match(root.innerHTML, /三瓶藥水/); assert.match(root.innerHTML, /不佔背包格/); assert.match(root.innerHTML, /不能存倉|存倉/); assert.doesNotMatch(root.innerHTML, /何時補給/);
  push(null);
  assert.match(root.innerHTML, />補給</); assert.doesNotMatch(root.innerHTML, /三瓶藥水/);
  scope.abort();
});

// G8L-211: the foot of both bags. Native has already left out the potions and the wings; the page must not count its rows instead.
test('the bag counter is the server\'s, never 105／100', () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard/gear-bag.js', import.meta.url), 'utf8');
  const shows = (text, rows, derived, inventoryLoading = false) => {
    const feet = {}, foot = (id) => feet[id] ??= { textContent: '', style: { setProperty(_, value) { feet.full = value; } } };
    const context = createContext({ $: foot, inventoryItems: Array(rows).fill({}), inventoryLoading, lastState: derived === null ? null : { derived } });
    runInContext(text + '\nrenderBagCount();', context);
    assert.equal(feet['#equipmentBagCount'].textContent, feet['#inventoryTotal'].textContent);
    return [feet['#inventoryTotal'].textContent, feet.full];
  };
  const check = (text) => {
    assert.deepEqual(shows(text, 105, { inventorySlots: 100, inventoryMaxSlots: 100 }), ['背包 100／100', '100%']);
    assert.deepEqual(shows(text, 74, { inventorySlots: 69, inventoryMaxSlots: 100 }), ['背包 69／100', '69%']);
    assert.deepEqual(shows(text, 3, { inventorySlots: 0, inventoryMaxSlots: 100 }), ['背包 0／100', '0%']);
    assert.deepEqual(shows(text, 105, null), ['背包 100／100', '100%'], 'before the server has said so');
    assert.deepEqual(shows(text, 7, {}), ['背包 7／100', '7%']);
    assert.deepEqual(shows(text, 101, { inventorySlots: 101, inventoryMaxSlots: 100 }), ['背包 100／100', '100%']);
    assert.equal(shows(text, 0, { inventorySlots: 69, inventoryMaxSlots: 100 }, true)[0], '背包讀取中');
  };
  check(source);
  for (const [from, to] of [['? derived.inventorySlots : items.length', '? items.length : items.length'], ['Math.min(max, ', '('], ['used * 100 / max', '100']]) {
    assert.equal(source.split(from).length, 2, 'one place: ' + from);
    assert.throws(() => check(source.replace(from, () => to)), undefined, 'survived: ' + from);
  }
});
