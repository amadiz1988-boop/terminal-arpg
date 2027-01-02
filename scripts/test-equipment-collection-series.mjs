import {seriesPreview, series, themes} from './lib/equipment-collection-series.mjs';
import {collectionNotice, greetings} from '../ops/ro-stack/dashboard/equipment-collection-notice.mjs';

function check(ok, label) {
  if (!ok) throw new Error(label);
}

const all = Object.values(series).flat();
check(all.length === 552 && new Set(all).size === all.length, 'one family per candidate ID');
const full = seriesPreview(all);
for (const family of full.families) {
  const ids = series[family.name];
  family.thresholds.forEach((need, i) => {
    const at = count => seriesPreview(ids.slice(0, count)).families.find(f => f.name === family.name).value;
    check(at(need - 1) === family.value * i / 4 && at(need) === family.value * (i + 1) / 4, family.name);
  });
}
for (const {name, slots, need = slots.length} of themes) {
  const oneOfEach = slots.map(slot => slot[0]);
  const at = count => seriesPreview(oneOfEach.slice(0, count)).sets.find(s => s.name === name);
  check(!at(need - 1).value && at(need).value && at(need).value === at(slots.length).value, name);
}
const hammers = seriesPreview([1502, 1505, 1524, 1524]);
check(hammers.families.find(f => f.name === '錘').value === 0.25 &&
  hammers.sets.find(s => s.name === '鐵匠三錘').value === 2, 'one registration, two rewards');
check(!seriesPreview([1502, 1502, 1505, -1]).families.some(f => f.value), 'no per-item gain');
check(!seriesPreview([1553, 1568, 1554, 1555]).sets.some(s => s.value), 'two versions of water cannot fill wind');
check(seriesPreview([1730, 1732, 1733]).sets.find(s => s.name === '四象獵弓').value === 2, 'optional ice bow');
const sum = key => full.families.filter(f => f.bonus === key).reduce((n, f) => n + f.value, 0);
check(sum('傷害與治療') === 7 && sum('生命與魔力上限') === 14 && sum('自然恢復量') === 28, 'series cap');

const texts = Object.values(greetings).flat();
check(texts.length === 18 && new Set(texts).size === texts.length && texts.every(t => /^[\p{Script=Han}，。！、？]+$/u.test(t)), 'Chinese only');
const hosts = Array.from({length: 7}, (_, i) => ({voice_id: 'test-' + i}));
const calls = [], news = {say: line => calls.push(line)}, motion = {badges: nodes => nodes[0].lit = true};
const notify = collectionNotice({news, hosts, index: '/test-index.json', motion});
const panel = {
  ownerDocument: {hidden: false, createElement: () => ({setAttribute() {}})},
  replaceChildren(...nodes) { this.rows = nodes; },
  prepend(node) { this.rows.unshift(node); },
  append(node) { this.rows.push(node); },
};
const receipt = {added: 3, achievements: [{kind: 'milestone', title: '錘系列'}, {kind: 'theme', title: '鐵匠三錘'}],
  changes: [{name: '傷害', before: 1, after: 1.25, unit: '%'}, {name: '力量', before: 0, after: 2}]};
notify({...receipt, added: 0}, panel);
notify({added: 1}, panel);
check(!calls.length, 'no voice on skips or ordinary progress');
for (let n = 0; n < 70; n++) notify(receipt, panel);
check(calls.length === 70 && panel.rows[0].lit && panel.rows.some(r => r.textContent?.includes('新增 0.25 個百分點')) &&
  panel.rows.some(r => r.textContent?.includes('力量　+0 → +2')), 'one announcement and both changes');
for (let i = 0; i < calls.length; i += 7)
  check(new Set(calls.slice(i, i + 7).map(c => c.who)).size === 7, 'seven speakers per round');
check(calls.every((c, i) => greetings.theme.includes(c.text) && c.who !== calls[i-1]?.who &&
  c.text !== calls[i-1]?.text && c.index === '/test-index.json'), 'no adjacent duplicates');
collectionNotice({motion})(receipt, panel);
check(greetings.theme.includes(panel.rows.at(-1).textContent), 'caption before audio production');
const milestone = {kind: 'milestone', title: '階段達成'};
for (const kind of ['series', 'complete', 'first', 'milestone']) {
  const achievements = [{kind, title: '成就'}];
  if (kind === 'complete') achievements.push(milestone, ...receipt.achievements);
  notify({added: 1, achievements}, panel);
  check(greetings[kind].includes(calls.at(-1).text), kind);
}
panel.ownerDocument.hidden = true;
notify(receipt, panel);
check(calls.length === 74, 'no background playback');
console.log('G8L-300 series and notice PASS');
