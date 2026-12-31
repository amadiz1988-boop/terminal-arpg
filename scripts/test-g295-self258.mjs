import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = name => readFileSync(new URL('../ops/ro-stack/dashboard/' + name + '.js', import.meta.url), 'utf8');
const app = read('app'), settings = read('hunt-settings');
const rail = {replaceChildren(...items) { this.items = items; }};
const paint = Function('$', 'document', 'isHuntBuffMap',
  app.slice(app.indexOf('const huntBuffIcon ='), app.indexOf('function isHuntBuffMap')) +
  app.slice(app.indexOf('let huntBuffDisplayKey'), app.indexOf('function renderAfkStatus')) +
  'return paintHuntBuffIcons;')(() => rail, {createElement: () => ({})}, map => map === 'field');
const rows = Function('effects', 'characterId', 'candidates', 'SKILL', 'row',
  settings.slice(settings.indexOf('    const passiveRow ='), settings.indexOf('    const adv =', settings.indexOf('    const passiveRow ='))) +
  'return passiveRow;');
function update(pb, map = 'field') {
  paint({character:{charId:7}, derived:{passiveBuffs:pb, runtimePhase:'AUTO_FARM', map, grindMap:map}});
  return rail.items.map(i => [i.src, i.alt]);
}
const spear = [[258, 6, 7]];
assert.deepEqual(update([[60, 2, 7]]), [['/ro/client/status/twohandquicken.png', '雙手劍加速 Lv 2']]);
assert.deepEqual(update(spear), [['/ro/client/status/spearquicken.png', '長矛加速術 Lv 6']]);
assert.deepEqual(update(spear, 'town'), []);
for (const pb of [[], [[258, 6, 8]], [[999, 3, 7]]]) assert.deepEqual(update(pb), []);
const show = pb => rows(pb, 7, [{id:258, learned:8}], h => h, JSON.stringify);
assert.match(show(spear), /CR_SPEARQUICKEN.*長矛加速術 Lv 6.*生效中/);
assert.match(show([[258, 6, 8]]), /未生效/);
assert.match(show([]), /未生效/);
assert.match(show(null), /等候伺服器確認/);
