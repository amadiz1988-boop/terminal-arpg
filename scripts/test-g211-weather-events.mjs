// G8L-211 全服氣象事件（docs/cloud/weather-1-news.md）：排程、地點、台詞、主播、小地圖標示。期望值來自工作單、台詞庫文件、地圖可走格，不是照程式算出來的。
// 最後一組：把規則一條一條改壞（只在暫存資料夾），同一套檢查一定要變紅。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { allOn } from './lib/weather-all-on.mjs';
import * as events from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import * as marks from '../ops/ro-stack/dashboard/odin-weather-marks.mjs';
import * as spots from '../ops/ro-stack/dashboard/odin-weather-spots.mjs';
import { gameDay, gameHour, weatherAt } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { windOf } from '../ops/ro-stack/dashboard/odin-weather-drift.mjs';
import { readBlock, readPack } from '../ops/ro-stack/dashboard/odin-map-cells.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), DASH = join(ROOT, 'ops/ro-stack/dashboard'), MIN = 60e3, DAY = 24 * 60 * MIN;
const STARTS = [Date.UTC(2026, 11, 29), Date.UTC(2027, 2, 1, 5, 17), Date.UTC(2029, 7, 20, 23, 59)]; // 三個不相干的 30 天
const month = (E, from) => { const out = []; for (let c = E.cycleAt(from); c <= E.cycleAt(from + 30 * DAY); c++) out.push(...E.cycleEvents(c)); return out; };

const CHECKS = {
  schedule({ E }) { // 同時最多 1 大 2 小；高峰 10～20 分鐘；高峰前 30～60 分鐘發布；階段照順序；同一張圖不撞
    for (const from of STARTS) {
      const list = month(E, from); assert.ok(list.length >= 30 * 18 * 0.98, `三十天 ${list.length} 件`);
      for (const e of list) {
        const p = e.phases, lead = (p.peak - p.announce) / MIN, peak = (p.fade - p.peak) / MIN;
        assert.ok(lead >= 30 && lead <= 60, `${e.id} 提前 ${lead}`); assert.ok(peak >= 10 && peak <= 20, `${e.id} 高峰 ${peak}`); assert.ok(p.announce < p.warn && p.warn < p.peak && p.peak < p.fade && p.fade < p.clear);
        assert.deepEqual([p.announce, p.warn, p.peak, p.fade, p.clear].map(t => E.phaseAt(e, t)), ['forecast', 'warn', 'peak', 'fade', 'clear']); assert.equal(E.phaseAt(e, p.announce - 1), null);
        assert.ok(E.intensityAt(e, p.peak - 10 * MIN) >= 0.3 * e.strength && E.intensityAt(e, p.clear) === 0 && E.intensityAt(e, p.peak) === e.strength, '播「出現」的時候要看得到');
      }
      const edges = list.flatMap(e => [[e.phases.announce, 1, e], [e.phases.clear, -1, e]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), live = new Set(); // 結束先算
      for (const [, way, e] of edges) {
        if (way < 0) { live.delete(e); continue; }
        for (const o of live) assert.ok(o.map !== e.map && o.place !== e.place, `${o.id} ${e.id} 同一個地方`);
        live.add(e); const big = [...live].filter(o => o.size === 'big').length; assert.ok(big <= 1 && live.size - big <= 2, `${new Date(e.phases.announce).toISOString()} 同時 ${big} 大 ${live.size - big} 小`);
      }
    }
  },
  variety({ E, S }) { for (const from of STARTS) assert.deepEqual([...new Set(month(E, from).map(e => e.kind))].sort(), Object.keys(S.KINDS).filter(k => !S.KINDS[k].unseen).sort(), '三十天內有畫面的每種都出現，沒畫面的一次都沒有'); },
  places({ E, S }) { // 停用、待補的不會排到；發生地一定有一句台詞念這個地名
    for (const from of STARTS) for (const e of month(E, from)) {
      assert.ok(S.KINDS[e.kind].rare?.place === e.place || S.LINES.some(l => l.kind === e.kind && l.place === e.place && !l.off), `${e.kind} ${e.place}`); // 稀有地點還沒錄音，只有字
      const at = S.PLACES[e.place].find(s => s.map === e.map && s.at[0] === e.x && s.at[1] === e.y); assert.ok(at && !at.todo && !at.not?.includes(e.kind), `${e.id} ${e.map}`);
    }
  },
  desert({ E }) { // 沙漠的大龍捲風：很少見（草原的三分之一上下）、只在沙暴剛捲進來時、不進城；塵捲風照舊是主角
    const n = { grass: 0, sand: 0, devil: 0 }, from = E.cycleAt(STARTS[0]); for (let c = from; c < from + 6 * 365; c++) for (const e of E.cycleEvents(c)) {
      const dry = /^mo/.test(e.map); if (e.kind === 'dustdevil' && dry) n.devil++; if (e.kind !== 'tornado') continue; n[dry ? 'sand' : 'grass']++; if (!dry) continue;
      const w = weatherAt(e.map, e.phases.peak); assert.ok(e.map === 'moc_ruins' && w.kind === 'sand' && e.phases.peak - w.startsAt < 15 * MIN, `${e.id} ${e.map} ${w.kind}`);
    }
    assert.ok(n.sand / n.grass > 0.2 && n.sand / n.grass < 0.45 && n.devil > 2 * n.sand, JSON.stringify(n));
  },
  words({ E, S }) { // 念的每一句：沒停用、地名對、念的時候是真的
    const text = new Map(S.LINES.map(l => [l.text, l]));
    { const e = E.cycleEvents(E.cycleAt(STARTS[0]))[0]; for (const l of S.LINES.filter(x => x.off)) assert.equal(E.lineFits(l, e, e.phases.announce), false, `停用：${l.text}`); }
    { const at = (d, h) => Date.UTC(2025, 11, 31, 16) + (8000 * 24 + d * 24 + h) * 5 * MIN, say = (now, peak) => E.lineFits({ when: 'tonight' }, { kind: 'noctiluca', phases: { peak, fade: peak + 10 * MIN } }, now); assert.deepEqual([say(at(0, 18), at(0, 22)), say(at(0, 22), at(1, 2)), say(at(0, 18), at(1, 22)), say(at(0, 6), at(0, 13))], [true, true, false, false], '今晚＝同一晚、而且是晚上'); }
    { const late = Date.UTC(2025, 11, 31, 16) + (8000 * 24 + 21) * 5 * MIN; assert.equal(E.lineFits({ when: 'eight' }, { kind: 'typhoon', phases: { peak: late + 5 * MIN, fade: late + 15 * MIN } }, late), false, '已經九點'); } // 颱風目前不排，直接問
    for (const from of STARTS) for (let c = E.cycleAt(from); c < E.cycleAt(from) + 180; c++) for (const n of E.cycleNotices(c)) {
      const e = n.event, h = gameHour(n.at), night = t => gameHour(t) >= 19 || gameHour(t) <= 5; assert.ok(n.words.length > 0 && n.words.every(w => w.text), n.id);
      for (const w of n.words.filter(x => x.voice)) {
        const l = text.get(w.text); assert.ok(l && !l.off, n.id); if (l.place) assert.ok(e.place.startsWith(l.place), `${n.id} ${l.place}`);
        if (w.text.includes('今晚八點')) { const eight = n.at + (20 - h) / 24 * 2 * 60 * MIN; assert.ok(h < 20 && eight >= e.phases.peak && eight < e.phases.fade, `${n.id} 現在 ${h} 點`); }
        else if (w.text.includes('今晚')) { assert.ok(night(e.phases.peak), n.id); assert.ok(gameDay(e.phases.peak - 5 * 5 * MIN) === gameDay(n.at - 5 * 5 * MIN), `${n.id} 不是同一晚`); }
        if (w.text.includes('今日')) assert.equal(gameDay(n.at), gameDay(e.phases.peak));
        if (/(夜空出現|上空流星)/.test(w.text)) assert.ok(night(n.at), n.id);
        if (/雨勢停歇|雨後放晴/.test(w.text)) { const now = weatherAt(e.map, n.at); assert.ok(now.rain === 0 && weatherAt(e.map, now.startsAt - 1).rain > 0 && h > 6 && h < 18, n.id); }
        if (w.text.includes('全食階段')) assert.equal(n.at, e.phases.peak); assert.doesNotMatch(w.text, /解除|已經結束/);
        if (w.text.includes('異常巨浪')) assert.ok(n.at === e.rogueAt && n.at > e.phases.peak && n.at < e.phases.fade);
      }
      const p = e.phases; const show = ['wonder', 'blue'].includes(e.grade); assert.equal(n.at, n.moment === 'ahead' ? p.announce : show ? p.peak : p.peak - 10 * MIN, `${n.id} 來看的高峰才播，危險的提早`); if (n.moment === 'now') assert.match(n.words.map(w => w.text).join(''), show ? /正在進行，約再持續\d+分鐘/ : /正在形成，約10分鐘後最強/); // 字和播出那一刻一致
       assert.doesNotMatch(n.words.map(w => w.text).join(''), /結束|解除/);
    }
    for (const from of STARTS) for (const e of month(E, from)) { const said = E.cycleNotices(E.cycleAt(e.phases.announce)).filter(n => n.event.id === e.id).map(n => n.moment); assert.deepEqual(said, ['ahead', 'now'], e.id); }
  },
  hosts({ E }) { for (const from of STARTS) { const list = E.noticesBetween(from, from + 30 * DAY); assert.ok(list.every(n => n.host >= 0 && n.host < 7)); list.forEach((n, i) => { if (i) assert.ok(n.at >= list[i - 1].at && n.host !== list[i - 1].host, `${list[i - 1].id} ${n.id} 連著同一位`); }); assert.equal(new Set(list.map(n => n.host)).size, 7); } },
};
const REAL = { E: events, S: spots };
void test('三十天：同時最多一大兩小、時間長度、同地不撞', () => CHECKS.schedule(REAL));
void test('三十天：每種現象都出現', () => CHECKS.variety(REAL));
void test('三十天：發生地和台詞念的地名一致，停用與待補的不會排到', () => CHECKS.places(REAL));
void test('三十天：每一句念的時候都是真的（今晚、今晚八點、雨停、全食、瘋狗浪）；一件事只有預告、正在發生各一則，結束不播', () => CHECKS.words(REAL));
void test('一年：沙漠的大龍捲風很少見、只跟著沙暴前緣來、不進城', () => CHECKS.desert(REAL));
void test('三十天：相鄰兩則不同主播，七位都輪到', () => CHECKS.hosts(REAL));

void test('任意兩台結果相同：不同時區、不同語言、不同查詢順序', () => {
  const ask = `import{createHash}from'node:crypto';const E=await import(${JSON.stringify(pathToFileURL(join(DASH, 'odin-weather-events.mjs')).href)});const h=createHash('sha256');const t0=${STARTS[0]};const q=[...Array(400).keys()].map(i=>t0+i*6.7*60e3);const back=process.env.BACK?[...q].reverse():q;const m=new Map(back.map(t=>[t,JSON.stringify([E.eventsAt(t),E.noticesNow(t),E.nextNotice(t)])]));for(const t of q)h.update(m.get(t));console.log(h.digest('hex'))`;
  const at = env => execFileSync(process.execPath, ['--input-type=module', '-e', ask], { encoding: 'utf8', env: { ...process.env, ...env } }).trim();
  const a = at({ TZ: 'Asia/Taipei', LANG: 'zh_TW.UTF-8' }), b = at({ TZ: 'America/New_York', LANG: 'en_US.UTF-8', BACK: '1' }); assert.match(a, /^[0-9a-f]{64}$/); assert.equal(a, b);
});
void test('eventsAt：現在的與未來兩小時內發布的', () => {
  const all = month(events, STARTS[0]);
  for (let i = 0; i < 500; i++) {
    const t = STARTS[0] + i * 17 * MIN, { current, upcoming } = events.eventsAt(t);
    assert.ok(current.every(e => e.phases.announce <= t && t < e.phases.clear && e.phase && e.intensity >= 0)); assert.ok(upcoming.every(e => e.phases.announce > t && e.phases.announce <= t + 120 * MIN));
    assert.deepEqual([...current, ...upcoming].map(e => e.id).sort(), all.filter(e => e.phases.clear > t && e.phases.announce <= t + 120 * MIN).map(e => e.id).sort());
  }
});
// 使用者 12/29：進行中＝正在發生、預告期＝預告，每件事剛好一則；結束的那一刻起什麼都沒有
const nowCheck = E => {
  const seen = new Set();
  for (let i = 0; i < 6000; i++) {
    const t = STARTS[1] + i * 7 * MIN, list = E.noticesNow(t), live = E.cycleEvents(E.cycleAt(t)).filter(e => e.phases.announce <= t && t < e.phases.clear); assert.deepEqual(list.map(n => n.event.id).sort(), live.map(e => e.id).sort()); if (!list.length) seen.add('none');
    list.forEach((n, k) => {
      const text = n.words.map(w => w.text).join(''), said = E.cycleNotices(E.cycleAt(t)).find(x => x.id === n.id); seen.add(n.moment); assert.equal(n.host, said.host, '中途進來也是同一位主播'); assert.equal(n.moment, t < said.at || n.moment === 'ahead' ? 'ahead' : 'now');
      if (n.moment === 'ahead') assert.ok(t < n.event.phases.peak && /約\d+分鐘後/.test(text), text); else { assert.ok(/正在(形成|進行|減弱)，約(再持續)?\d+分鐘/.test(text), text); assert.ok(text.includes(events.stateText(n.event, t)), '和展開那一行同一句'); } if (k && list[k - 1].moment === 'ahead') assert.equal(n.moment, 'ahead', '正在發生的先播');
    });
  }
  assert.deepEqual([...seen].sort(), ['ahead', 'none', 'now']);
  for (const e of month(E, STARTS[0]).slice(0, 80)) { assert.ok(E.noticesNow(e.phases.clear - 1).some(n => n.id === `${e.id}:now`)); assert.ok(!E.noticesNow(e.phases.clear).some(n => n.event.id === e.id), '結束了'); }
};
void test('中途打開：進行中播「正在發生」、預告期播「預告」、結束的什麼都沒有', () => nowCheck(events));
void test('台詞表和台詞庫文件逐字相同、順序相同（163 句）；停用的都寫了原因', () => {
  const doc = readFileSync(join(ROOT, 'docs/WEATHER_BROADCAST_SCRIPTS.md'), 'utf8').split('\n').filter(l => /^\d+\. /.test(l)).map(l => l.replace(/^\d+\. /, '').trim());
  assert.equal(doc.length, 163); assert.deepEqual(spots.LINES.map(l => l.text), doc);
  for (const l of spots.LINES) { if (l.place) assert.ok(l.text.includes(l.place), l.text); if (l.off) assert.ok(l.why); }
  assert.deepEqual(spots.LINES.map((l, i) => (l.off ? i + 1 : 0)).filter(Boolean), [6, 22, 29, 31, 46]);
});
void test('天氣的每一則第一句都有錄音可念；補錄的句子不改變排程會去的地方', () => {
  for (const from of STARTS) for (let c = events.cycleAt(from); c < events.cycleAt(from) + 360; c++) for (const n of events.cycleNotices(c)) if (!n.event.show) assert.equal(n.words[0].voice, true, `${n.event.kind} ${n.event.place} ${n.moment}`);
  for (const l of spots.LINES.filter(x => x.more)) assert.ok(!l.off && !l.when && ['ahead', 'now'].includes(l.say), l.text);
  assert.deepEqual(spots.placesOf('eclipse').toSorted(), ['吉芬', '普隆德拉'].toSorted());
});
void test('地名與地圖一致；座標站得到、和整張圖連著、從觀看點直直走得到', () => {
  const names = JSON.parse(readFileSync(join(ROOT, 'public/ro/data/map-names.json'), 'utf8')).entries;
  const BELONG = { 艾爾貝塔: /艾爾貝塔/, 龜島: /烏龜島/, 普隆德拉: /普隆德拉/, 斐揚: /斐揚/, 夢羅克: /夢羅克|蘇克拉特沙漠/, 吉芬: /吉芬/, 艾音布羅克: /艾音布羅克/, 姜餅城: /薑餅城/, 龍之城: /龍之城/, 天津町: /天津町/, 崑崙: /崑崙/, 汶巴拉: /汶巴拉/ };
  const FIXED = { 普隆德拉南門外: 'prt_fild08', 普隆德拉西門外: 'prt_fild05', 斐揚森林: 'pay_fild01' }, kept = {};
  const grid = map => kept[map] ??= (() => {
    const p = readPack(new Uint8Array(readFileSync(join(ROOT, `public/ro/data/odin-map-cells/${map}.bin`)))), { width: w, height: h } = p, walk = new Uint8Array(w * h), group = new Int32Array(w * h).fill(-1), sizes = [];
    for (let by = 0; by < p.blocksY; by++) for (let bx = 0; bx < p.blocksX; bx++) { const b = readBlock(p, bx, by); b.types.forEach((t, i) => { walk[(by * 64 + Math.floor(i / b.width)) * w + bx * 64 + i % b.width] = t & 2; }); }
    for (let x = 0; x < w; x++) walk[x] = walk[(h - 1) * w + x] = 0; for (let y = 0; y < h; y++) walk[y * w] = walk[y * w + w - 1] = 0; // 圖邊那一圈不算
    for (let s = 0; s < w * h; s++) if (walk[s] && group[s] < 0) { const q = [s]; group[s] = sizes.length; for (const i of q) for (const j of [i - 1, i + 1, i - w, i + w]) if (walk[j] && group[j] < 0) { group[j] = sizes.length; q.push(j); } sizes.push(q.length); }
    return { w, h, walk, main: i => walk[i] && group[i] === sizes.indexOf(Math.max(...sizes)) };
  })();
  for (const [place, list] of Object.entries(spots.PLACES)) for (const s of list) {
    const key = Object.keys(BELONG).filter(k => place.startsWith(k)).at(-1); assert.match(names[s.map], BELONG[key], `${place} ${s.map}`); if (FIXED[place]) assert.equal(s.map, FIXED[place]);
    if (s.todo) { assert.ok(s.why); continue; }
    const g = grid(s.map), i = ([x, y]) => y * g.w + x; assert.ok(g.main(i(s.at)), `${place} ${s.at}`); assert.ok(g.main(i(s.view)), `${place} ${s.view}`);
    const dx = s.at[0] - s.view[0], dy = s.at[1] - s.view[1], n = Math.max(Math.abs(dx), Math.abs(dy)); assert.ok(n >= 6 && n <= 14); for (let k = 0; k <= n; k++) assert.ok(g.walk[i([Math.round(s.view[0] + dx * k / n), Math.round(s.view[1] + dy * k / n)])], `${place} ${s.view}→${s.at}`);
    if (['天津町', '普隆德拉櫻花大道'].includes(place)) { const w = windOf({ id: 'w', kind: 'petals', x: s.at[0], y: s.at[1], view: { x: s.view[0], y: s.view[1] } }); assert.ok(Math.abs(Math.hypot(...w) - 1) < 1e-9 && -(w[0] * dx + w[1] * dy) / Math.hypot(dx, dy) > 0.999, `${place}：花要從樹那邊吹向觀看點`); }
    if (s.focus) assert.ok(!g.walk[i(s.focus)], '海上的點本來就站不到');
  }
});
void test('小地圖標示：發布後到解除前才標、照地圖挑、每種都有圖示；點了把觀看點交出去，沒接就不動', () => {
  const e = month(events, STARTS[0]).find(x => x.phases.announce > STARTS[0]), p = e.phases, ids = (t, map) => marks.marksAt(t, map).map(m => m.id);
  assert.ok(!ids(p.announce - 1).includes(e.id) && ids(p.announce).includes(e.id) && ids(p.clear - 1, e.map).includes(e.id) && !ids(p.clear).includes(e.id) && !ids(p.peak, 'g8l_hub').length);
  const m = marks.marksAt(p.peak, e.map).find(x => x.id === e.id), went = []; assert.ok(m.pulse && m.color.startsWith('#') && m.label.includes(e.name)); assert.deepEqual(marks.markPoint({ x: 49.5, y: 24.5 }, { width: 100, height: 100 }), { left: 0.5, top: 0.75 });
  assert.equal(marks.pressMark(m, p.peak), false); assert.equal(marks.pressMark(m, p.peak, to => went.push(to)), true); assert.equal(marks.pressMark(m, p.clear, to => went.push(to)), false); assert.deepEqual(went, [{ map: e.map, x: e.view.x, y: e.view.y }]);
  assert.deepEqual(Object.keys(spots.KINDS).filter(k => spots.KINDS[k].unseen).sort(), ['ashfall', 'fireflies', 'hail', 'heatwave', 'mirage']); // 工作單：沒有畫面的先不排
  assert.equal(spots.shownText('姜餅城一帶'), '薑餅城一帶'); // 畫面上的城名照遊戲
  for (const kind of Object.keys(spots.KINDS)) assert.match(marks.markIcon(kind), /<path d="M[^"]+"/, kind);
});

// 大船、飛空艇：預設關＝和沒有這兩筆一樣；打開只靠改資料（暫存夾裡改），排程、播報、標示、飛過去的觀賞點就都有了
const copied = async (dir, name, edit) => { const home = mkdtempSync(join(dir, `${name}-`)); for (const f of ['odin-weather-events.mjs', 'odin-weather-spots.mjs', 'odin-weather-marks.mjs', 'odin-gfx-sky.mjs', 'odin-weather-orders.mjs']) copyFileSync(join(DASH, f), join(home, f)); const at = join(home, 'odin-weather-spots.mjs'); writeFileSync(at, edit(allOn(readFileSync(at, 'utf8')))); const load = f => import(pathToFileURL(join(home, f)).href); return { E: await load('odin-weather-events.mjs'), S: await load('odin-weather-spots.mjs'), M: await load('odin-weather-marks.mjs') }; };
void test('觀賞事件（大船、飛空艇）：預設關；打開就排、天氣警報優先時只播取消那一句', async () => {
  assert.deepEqual(spots.SHOWS.map(s => [s.kind, s.on]), [['ship', false], ['airship', false]]); assert.ok(month(events, STARTS[0]).every(e => !e.show));
  const csv = spots.SHOWS.flatMap(s => Object.values(s.says).flat()); assert.equal(new Set(csv).size, 12, '台詞檔 12 句（結尾另計）'); for (const s of spots.SHOWS) assert.ok(s.at - s.lead >= 0 && s.at + s.come + s.stay + s.leave <= s.every && 240 % s.every === 0, `${s.kind} 落在同一段裡`);
  const dir = mkdtempSync(join(tmpdir(), 'weather-shows-'));
  try {
    const { E, M } = await copied(dir, 'on', t => t.replaceAll('on: false', 'on: true').replace('spots: []', "spots: [{ place: '吉芬', ...PLACES.吉芬[0] }]")); let held = 0, sailed = 0;
    for (const from of STARTS) {
      const list = month(E, from), weather = list.filter(e => !e.show); assert.deepEqual(weather, month(events, from), '天氣一件都沒變');
      for (const e of list.filter(x => x.show)) {
        const clash = weather.some(w => ['yellow', 'orange', 'red'].includes(w.grade) && (w.map === e.map || w.place === e.place) && w.phases.warn < e.phases.clear && e.phases.warn < w.phases.clear), p = e.phases, at = t => E.noticesNow(t).filter(n => n.event.id === e.id), text = t => at(t)[0].words[0].text; assert.equal(e.held, clash, e.id);
        if (clash) { held++; assert.deepEqual(E.cycleNotices(E.cycleAt(p.announce)).filter(n => n.event.id === e.id).map(n => n.moment), ['held']); assert.deepEqual(at(p.announce)[0].words.map(w => w.text), e.show.says.held); assert.ok(!E.eventsAt(p.peak, 0).current.some(x => x.id === e.id) && !M.marksAt(p.peak).some(x => x.id === e.id), '取消＝沒有標示、飛不過去'); continue; }
        sailed++; assert.deepEqual([p.announce, p.warn, p.peak, p.fade].map(at).map(l => l.map(n => n.moment)), [['ahead'], ['now'], ['now'], ['now']]); ['ahead', 'come', 'stay', 'leave'].forEach((k, i) => { const said = text([p.announce, p.warn, p.peak, p.fade][i]); assert.ok(e.show.says[k].length ? e.show.says[k].includes(said) : /正在進行，約再持續\d+分鐘/.test(said), k); }); assert.equal(at(p.clear).length, 0); assert.match(M.marksAt(p.peak).find(x => x.id === e.id).icon, /d="M/); assert.ok(E.eventsAt(p.peak, 0).current.find(x => x.id === e.id).view);
      }
      E.noticesBetween(from, from + 30 * DAY).forEach((n, i, all) => { if (i) assert.notEqual(n.host, all[i - 1].host); });
    }
    assert.ok(held > 0 && sailed > 500, `取消 ${held}、到場 ${sailed}`);
    const off = await copied(dir, 'nopri', t => t.replaceAll('on: false', 'on: true')); assert.ok(month(off.E, STARTS[0]).every(e => e.kind !== 'airship'), '沒有停靠點就不排');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ── 改壞 ──
const EV = 'odin-weather-events.mjs', SP = 'odin-weather-spots.mjs';
const MUTANTS = [
  ['schedule', EV, 'peak + length + TIMES.fade * MIN <= start + CYCLE', 'peak + length <= start + CYCLE + 60 * MIN', '事件超出自己那一輪'],
  ['schedule', EV, 'lead: Object.freeze([30, 60])', 'lead: Object.freeze([20, 60])', '太晚預報'],
  ['schedule', EV, 'others.some(o => (o.map === map || o.place === place) && overlap(o.phases, time)) || ', '', '同一個地方同時兩件事'],
  ['variety', EV, '&& !KINDS[k].unseen)', "&& !KINDS[k].unseen && k !== 'thunder')", '漏排一種'],
  ['variety', EV, ' && !KINDS[k].unseen', '', '沒有畫面的也排'],
  ['places', SP, ".filter(p => PLACES[p]?.some(s => !s.todo && !s.not?.includes(kind)))", '', '待補座標被排到'],
  ['places', EV, '!s.todo && ', '', '待補座標被挑到'], ['places', EV, ' && !s.not?.includes(kind)', '', '水龍捲排到大船正前方'],
  ['words', EV, 'if (line.off || ', 'if (', '停用的台詞被念'],
  ['words', EV, "if (line.when === 'eight')", 'if (false)', '不是八點也說八點'],
  ['words', EV, "return evening(ms) === evening(peak) && inHours(peak, KINDS.noctiluca.hours);", 'return true;', '不同晚也說今晚'],
  ['words', EV, "if (K.after !== 'rain') return true;", 'return true;', '沒下雨也有彩虹'],
  ['words', EV, 'K.hours && !(', 'false && !(', '白天有流星雨'],
  ['now', EV, 'e.phases.clear > ms && e.phases.announce <= ms + ahead)', 'e.phases.clear + 5 * MIN > ms && e.phases.announce <= ms + ahead)', '結束了還在播'],
  ['now', EV, "ms < nowFrom(event) ? 'ahead' : 'now'", "'ahead'", '正在發生還說預告'],
  ['words', EV, "event.grade === 'wonder' || event.grade === 'blue' ? ", 'false ? ', '高峰前就把「正在發生」播掉'], ['words', EV, "event.grade === 'wonder' || event.grade === 'blue' ? ", 'true ? ', '警報等到高峰才播'],
  ['words', EV, "[['ahead', event.phases.announce], ['now', nowFrom(event)]]", "[['ahead', event.phases.announce], ['now', nowFrom(event)], ['now', event.phases.fade]]", '同一種播兩次'],
  ['desert', EV, ' || (place === rare?.place && !rare.when(weatherAt(map, peak), peak))', '', '晴天憑空出現沙漠龍捲風'], ['desert', SP, 'odds: 0.6', 'odds: 1', '沙漠龍捲風太常出現'],
  ['hosts', EV, 'if (h !== before && mod(h + reach, HOSTS) !== after) return h;', 'return h;', '兩輪接頭同一位'],
];
CHECKS.now = ({ E }) => nowCheck(E);
void test('改壞任何一條規則，檢查會變紅', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weather-mutants-'));
  try {
    for (const [i, [check, file, from, to, why]] of MUTANTS.entries()) {
      const home = mkdtempSync(join(dir, `${i}-`)); for (const f of [EV, SP, 'odin-gfx-sky.mjs', 'odin-weather-orders.mjs']) copyFileSync(join(DASH, f), join(home, f));
      writeFileSync(join(home, SP), allOn(readFileSync(join(home, SP), 'utf8'))); const source = readFileSync(join(home, file), 'utf8').replaceAll('\r\n', '\n'); assert.equal(source.split(from).length, 2, `${why}：原文要剛好一處`);
      writeFileSync(join(home, file), source.replace(from, () => to));
      const load = f => import(pathToFileURL(join(home, f)).href), mutant = { E: await load(EV), S: spots }; assert.throws(() => CHECKS[check](mutant), undefined, `活著的改壞：${why}`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// 頁面端「播過沒有」：不開瀏覽器，假的頁面讓樣式載不到（每一則一輪到就跳過），只看它挑了哪幾則。真的畫面與聲音在 test-g211-weather-news.mjs
void test('頁面端：同一則只播一次、重新整理不重播、背景不挑也不連線、回到前景只看當下、結束了什麼都沒有', async () => {
  const { createWeatherNews } = await import('../ops/ro-stack/dashboard/odin-weather-news.mjs'), kept = new Map(), store = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: k => void kept.delete(k) }, hadWindow = globalThis.window; globalThis.window = Object.assign(new EventTarget(), { localStorage: store }); globalThis.localStorage ??= store;
  const tick = () => new Promise(r => setTimeout(r, 30)), calls = [], sounds = []; let ms = 0;
  const open = () => {
    const on = {}, doc = { hidden: false, body: { append() {} }, addEventListener: (k, f) => { on[k] = f; }, removeEventListener: k => { delete on[k]; }, createElement: () => { const f = {}; return { dataset: {}, addEventListener: (k, g) => { f[k] = g; }, remove() {}, f }; }, head: { append: link => { said.push(ms); queueMicrotask(() => link.f.error()); }, querySelector: () => null } }, said = [];
    const news = createWeatherNews({ doc, now: () => ms, store, fetcher: async p => { calls.push(p); return { ok: false, status: 404 }; }, makeAudio: () => { sounds.push(1); return {}; } });
    return { news, said, see: hidden => { doc.hidden = hidden; on.visibilitychange(); } };
  };
  try {
    const e = month(events, STARTS[0]).find(x => events.eventsAt(x.phases.announce + MIN, 0).current.length === 1 && events.eventsAt(events.nowFrom(x) + MIN, 0).current.length === 1 && events.eventsAt(x.phases.clear + MIN, 0).current.length === 0), heard = () => Object.keys(JSON.parse(kept.get('g8l-weather-heard') ?? '{}')), now = events.nowFrom(e), on = { on: true, index: '/i.json' };
    ms = e.phases.announce + MIN; let page = open(); page.news.set(on); await tick(); assert.deepEqual(heard(), [`${e.id}:ahead`]); assert.equal(page.said.length, 1); page.see(true); page.see(false); await tick(); assert.equal(page.said.length, 1, '回到前景不重播'); page.news.stop();
    page = open(); page.news.set(on); await tick(); assert.equal(page.said.length, 0, '重新整理不重播');
    page.see(true); const asked = calls.length; ms = now + MIN; await tick(); assert.deepEqual([page.said.length, calls.length], [0, asked], '背景：不挑、不連線'); page.see(false); await tick(); assert.deepEqual([page.said.length, heard()], [1, [`${e.id}:ahead`, `${e.id}:now`]]); page.news.stop();
    kept.clear(); page = open(); page.news.set(on); await tick(); assert.deepEqual(heard(), [`${e.id}:now`], '中途打開只有正在發生，不補預告'); page.news.stop();
    kept.clear(); ms = e.phases.clear; page = open(); page.news.set(on); await tick(); assert.deepEqual([page.said.length, heard()], [0, []], '結束了什麼都不出'); page.news.stop();
    kept.clear(); ms = now - 60; page = open(); page.news.set(on); await tick(); assert.deepEqual(heard(), [`${e.id}:ahead`]); ms = now + 5; await new Promise(r => setTimeout(r, 150)); assert.deepEqual(heard(), [`${e.id}:ahead`, `${e.id}:now`], '開著的頁面：一顆鬧鐘睡到那一刻'); page.news.stop(); assert.equal(sounds.length, 0);
  } finally { if (hadWindow === undefined) delete globalThis.window; else globalThis.window = hadWindow; }
});
