import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {startServer, openPage, DESKTOP, PHONE} from './lib/top-bar-browser-checks.mjs';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const buffs = [
  [29, 'inc-agi', '加速術'],
  [33, 'angelus', '天使之障壁'],
  [34, 'blessing', '天使之賜福'],
  [66, 'impositio', '神威祈福'],
  [75, 'gloria', '幸運之頌歌'],
  [155, 'shout', '大聲吶喊'],
  [60, 'twohandquicken', '雙手劍加速'],
  [111, 'adrenaline', '速度激發'],
];
for (const size of [DESKTOP, PHONE]) test('G8L-295 B pb ' + size.width, async t => {
  const server = await startServer();
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await openPage(browser, server, size);
  const catalog = {jobs: {0: {skills: []}}};
  await page.route('**/ro/data/skill-trees.json*', r => r.fulfill({json: catalog}));
  await page.locator('[data-tab="hunt"]').first().evaluate(el => el.click());
  await page.evaluate(async catalog => {
    const {defaultCanonicalConfig} = await import('/config-schema.mjs');
    await import('/hunt-settings.js');
    skillTreeData = catalog;
    lastState = {character: {charId: 7, classId: 0}, derived: {}};
    const map = 'prt_fild08', field = {map, kind: 'farm', farmSelectionAvailable: true};
    farmMapAvailabilityData = {maps: [field], towns: [],
      destinationList: {wild: [field], caves: [], towns: []},
      worldMap: {maps: {[map]: {normalMonsterCount: 5, category: 'NORMAL_FIELD'}}}};
    stateDeltaClient.handle('full', {cid: 7, epoch: 'b', seq: 1, f: {
      map, grind: {map}, phase: 'AUTO_FARM',
      sk: {reset: true, rows: [[60, 5, false]], removed: [], more: false},
    }});
    const root = document.querySelector('#configEditor');
    await GhostIslandHuntSettings.mount(root, {getContext: huntSettingsContext, adapter: {
      getConfig: async () => ({config: defaultCanonicalConfig(0), execution: {editable: true,
        capabilities: {'supply.weightTriggerPercent': 'SUPPORTED'}}}),
    }});
    root.querySelector('[data-tab="huntSkills"]').click();
  }, catalog);
  let seq = 1;
  const push = f => page.evaluate(frame => {
    stateDeltaClient.handle('delta', frame);
    if (pushApplyFailed) throw Error('push failed');
  }, {cid: 7, epoch: 'b', seq: ++seq, f});
  const rail = page.locator('#huntPassiveBuffs');
  const rows = page.locator('[data-passive-buffs] .hs-txt');
  const images = () => rail.locator('img').evaluateAll(xs => xs.map(x => [x.getAttribute('src'), x.alt]));
  const self = [60, 4, 7];
  const expected = ([, icon, name]) => ['/ro/client/status/' + icon + '.png', name + ' Lv 4'];
  const base = expected(buffs.find(([id]) => id === 60));
  await push({pb: [[60, 4, 99], [99999, 1, 7]]});
  assert.deepEqual(await images(), []);
  for (const item of buffs.filter(([id]) => id !== 60)) {
    const [id,, name] = item;
    for (const source of [7, 99]) {
      const pb = [self, [id, 4, source]];
      await push({pb});
      assert.deepEqual(await images(), [base, expected(item)]);
      assert.equal(await rows.last().textContent(),
        name + ' Lv 4生效中・' + (source === 7 ? '自身提供' : '他人提供'));
      assert.deepEqual(await page.evaluate(() => lastState.derived.passiveBuffs), pb);
    }
    await push({pb: [self, [id, 0, 7], [id, 4], [id, 4, -1]]});
    assert.deepEqual(await images(), [base]);
    assert.equal(await rows.count(), 1);
  }
  const pb = buffs.map(([id]) => [id, 4, id === 60 ? 7 : 99]);
  await push({pb});
  assert.deepEqual(await images(), buffs.map(expected));
  assert.equal(await rail.isVisible(), true);
  await rail.evaluate(el => el.parentElement.toggleAttribute('data-odin-capture', true));
  assert.equal(await rail.isVisible(), false);
  await rail.evaluate(el => el.parentElement.toggleAttribute('data-odin-capture', false));
  assert.equal(await rail.isVisible(), true);
  await push({phase: 'IDLE'});
  assert.equal(await rail.isVisible(), false);
  await push({phase: 'AUTO_FARM'});
  await push({supply: {phase: 'SUPPLY'}});
  assert.equal(await rail.isVisible(), false);
  await push({supply: null, map: 'g8l_hub', grind: {map: 'g8l_hub'}});
  assert.equal(await rail.isVisible(), false);
  await push({map: 'prt_fild08', grind: {map: 'prt_fild08'}});
  assert.deepEqual(await images(), buffs.map(expected));
  await page.evaluate(frame => {
    if (stateDeltaClient.handle('full', frame) !== 'full' || pushApplyFailed)
      throw Error('cropped reconnect full was not applied');
  }, {cid: 7, epoch: 'b', seq: ++seq, f: {
    map: 'prt_fild08', grind: {map: 'prt_fild08'}, phase: 'AUTO_FARM', pb: null,
  }});
  assert.equal(await page.evaluate(() => lastState.derived.passiveBuffs), null);
  assert.deepEqual(await images(), []);
  await push({pb});
  assert.deepEqual(await images(), buffs.map(expected));
  await push({pb: []});
  assert.deepEqual(await images(), []);
  assert.match(await rows.first().textContent(), /雙手劍加速.*未生效/);
});
