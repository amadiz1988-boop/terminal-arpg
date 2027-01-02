import {readFileSync} from 'node:fs';
import {seriesPreview, series, themes} from './lib/equipment-collection-series.mjs';
import {collectionNotice, greetings} from '../ops/ro-stack/dashboard/equipment-collection-notice.mjs';

function check(ok, label) {
  if (!ok) throw new Error(label);
}

const all = Object.values(series).flat();
check(all.length === 552 && new Set(all).size === all.length, 'one family per candidate ID');
const full = seriesPreview(all);
check(themes.length === 178 && new Set(themes.map(t => t.name)).size === 178, 'unique stories');
check(themes.filter(t => t.family).length === 172 && full.families.length === 21, 'six cross-family stories');
const book = readFileSync(new URL('../docs/g8l-300-collection-recording.md', import.meta.url), 'utf8');
const lines = book.split('\n').filter(line => /^\| [^|]+ \| \d+ /.test(line));
check(lines.length === themes.length, 'one recording per story');
for (const [i, {name, ids, family, rewards}] of themes.entries()) {
  const [, title, items, reward, story, scene, cue, line] = lines[i].split('|').map(s => s.trim());
  check(title === name && items.split('、').map(s => parseInt(s, 10)).join() === ids.join(), name + ' roster');
  check(story && scene && /^[1-7] 號，.+/.test(cue) && line.includes(name.replace('・','，')) && line.includes('恭喜') &&
    /^[\p{Script=Han}，。！、？]+$/u.test(line), name + ' spoken Chinese');
  const only = seriesPreview(ids).sets[i];
  check(ids.length >= 2 && new Set(ids).size === ids.length && only.complete && !only.missing.length &&
    (!family || ids.every(id => series[family].includes(id))), name);
  const label = Object.entries(rewards).map(([k,v]) => k+' +'+v+('力量敏捷體質智力靈巧幸運'.includes(k)?'':'%')).join('、');
  check(label === reward && JSON.stringify(only.rewards) === JSON.stringify(rewards), name+' reward');
  for (const id of ids) {
    const other = all.filter(n => n !== id);
    const partial = seriesPreview([...other, ...other]).sets[i];
    check(!partial.complete && partial.missing.join() === String(id) && !Object.keys(partial.rewards).length,
      name + ' missing ' + id);
  }
}
const has = (name, ids) => seriesPreview(ids).sets.find(s => s.name === name).complete;
check(!has('四象獵弓', [1730, 1732, 1733]) && has('四象獵弓', [1730, 1731, 1732, 1733]), 'ice bow required');
check(has('金銀一對', [2610, 2611]) && !has('金銀一對', [2610, 2614, 2615]), 'pair');
check(!has('四靈之書・吉芬初卷', [1553, 1554, 1555, 1571]) &&
  has('四靈之書・古城續卷', [1568, 1569, 1570, 1571]), 'separate editions');
const hammers = seriesPreview([1502, 1505, 1524, 1524]);
const hammer = hammers.sets.find(s => s.name === '鐵匠三錘');
check(hammer.rewards.力量 === 4 && hammer.rewards.傷害與治療 === 1.25, 'one registration, two rewards');
check(!seriesPreview([1502, 1502, 1505, 1520]).sets.some(t => t.complete), 'no arbitrary three');
check(seriesPreview([...all.slice(0,27),-1,all[0],null,'1502']).stage.percent === 0, 'eligible IDs only');
check(seriesPreview(all.slice(0,28)).stage.percent === 5, 'progress before group completion');
check(full.count === 552 && full.stage.percent === 100 && full.sets.every(t => t.complete), 'full');
check(JSON.stringify(full.totals) === JSON.stringify({
  傷害與治療:50, 生命與魔力上限:50, 自然恢復量:50, 怪物減傷:15, 移動速度:12,
  力量:27, 敏捷:27, 體質:27, 智力:27, 靈巧:27, 幸運:27,
}), 'approved V4 totals');
check(JSON.stringify(seriesPreview([...all,...all]).totals) === JSON.stringify(full.totals), 'account dedup');
check(themes.filter(t=>t.grade==='傳說・首領').length === 41, 'boss tier');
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
const receipt = {added: 3, achievements: [{kind: 'milestone', title: '整體進度達標'}, {kind: 'theme', title: '鐵匠三錘'}],
  changes: [{name: '傷害', before: 1, after: 1.15, unit: '%'}, {name: '力量', before: 0, after: 2}]};
notify({...receipt, added: 0}, panel);
notify({added: 1}, panel);
check(!calls.length, 'no voice on skips or ordinary progress');
for (let n = 0; n < 70; n++) notify(receipt, panel);
check(calls.length === 70 && panel.rows[0].lit && panel.rows.some(r => r.textContent?.includes('新增 0.15 個百分點')) &&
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
