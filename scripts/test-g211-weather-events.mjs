// G8L-211 全服氣象事件（docs/cloud/weather-1-news.md）：排程、地點、台詞、主播、小地圖標示。期望值來自工作單、台詞庫文件、地圖可走格，不是照程式算出來的。
// 最後一組：把規則一條一條改壞（只在暫存資料夾），同一套檢查一定要變紅。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as events from '../ops/ro-stack/dashboard/odin-weather-events.mjs';
import * as marks from '../ops/ro-stack/dashboard/odin-weather-marks.mjs';
import * as spots from '../ops/ro-stack/dashboard/odin-weather-spots.mjs';
import { gameDay, gameHour, weatherAt } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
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
      assert.ok(S.LINES.some(l => l.kind === e.kind && l.place === e.place && !l.off), `${e.kind} ${e.place}`);
      const at = S.PLACES[e.place].find(s => s.map === e.map && s.at[0] === e.x && s.at[1] === e.y); assert.ok(at && !at.todo, `${e.id} ${e.map}`);
    }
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
        if (w.text.includes('全食階段')) assert.equal(n.at, e.phases.peak);
        if (w.text.includes('異常巨浪')) assert.ok(n.at === e.rogueAt && n.at > e.phases.peak && n.at < e.phases.fade);
      }
      const p = e.phases; if (n.moment === 'publish') assert.equal(n.at, p.announce); if (n.moment === 'soon') assert.equal(n.at, p.peak - 10 * MIN); if (n.moment === 'clear') assert.equal(n.at, p.clear);
    }
    for (const from of STARTS) for (const e of month(E, from)) { const said = E.cycleNotices(E.cycleAt(e.phases.announce)).filter(n => n.event.id === e.id).map(n => n.moment); for (const m of ['publish', 'soon', 'clear']) assert.equal(said.filter(x => x === m).length, 1, `${e.id} ${m}`); }
  },
  hosts({ E }) { for (const from of STARTS) { const list = E.noticesBetween(from, from + 30 * DAY); assert.ok(list.every(n => n.host >= 0 && n.host < 7)); list.forEach((n, i) => { if (i) assert.ok(n.at >= list[i - 1].at && n.host !== list[i - 1].host, `${list[i - 1].id} ${n.id} 連著同一位`); }); assert.equal(new Set(list.map(n => n.host)).size, 7); } },
};
const REAL = { E: events, S: spots };
void test('三十天：同時最多一大兩小、時間長度、同地不撞', () => CHECKS.schedule(REAL));
void test('三十天：每種現象都出現', () => CHECKS.variety(REAL));
void test('三十天：發生地和台詞念的地名一致，停用與待補的不會排到', () => CHECKS.places(REAL));
void test('三十天：每一句念的時候都是真的（今晚、今晚八點、雨停、全食、瘋狗浪）；發布、高峰前 10 分鐘、解除各一則', () => CHECKS.words(REAL));
void test('三十天：相鄰兩則不同主播，七位都輪到', () => CHECKS.hosts(REAL));

void test('任意兩台結果相同：不同時區、不同語言、不同查詢順序', () => {
  const ask = `import{createHash}from'node:crypto';const E=await import(${JSON.stringify(pathToFileURL(join(DASH, 'odin-weather-events.mjs')).href)});const h=createHash('sha256');const t0=${STARTS[0]};const q=[...Array(400).keys()].map(i=>t0+i*6.7*60e3);const back=process.env.BACK?[...q].reverse():q;const m=new Map(back.map(t=>[t,JSON.stringify([E.eventsAt(t),E.catchUp(t),E.nextNotice(t)])]));for(const t of q)h.update(m.get(t));console.log(h.digest('hex'))`;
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
void test('上線補一則：有事件就有一則、說的是現在的狀況；沒事件就沒有', () => {
  const seen = new Set();
  for (let i = 0; i < 6000; i++) {
    const t = STARTS[1] + i * 7 * MIN, n = events.catchUp(t), { current } = events.eventsAt(t, 0); assert.equal(n === null, current.length === 0); if (!n) { seen.add('none'); continue; }
    const phase = events.phaseAt(n.event, t); seen.add(phase); const text = n.words.map(w => w.text).join(''); assert.ok(n.words.length && n.host >= 0);
    if (current.some(e => e.phase === 'peak')) assert.equal(phase, 'peak'); if (phase === 'peak') { assert.match(text, /正值高峰/); assert.doesNotMatch(text, /即將/); } if (phase === 'fade') assert.match(text, /正在減弱/);
  }
  assert.deepEqual([...seen].sort(), ['fade', 'forecast', 'none', 'peak', 'warn']);
});
void test('台詞表和台詞庫文件逐字相同、順序相同（48 句）；停用的都寫了原因', () => {
  const doc = readFileSync(join(ROOT, 'docs/WEATHER_BROADCAST_SCRIPTS.md'), 'utf8').split('\n').filter(l => /^\d+\. /.test(l)).map(l => l.replace(/^\d+\. /, '').trim());
  assert.equal(doc.length, 48); assert.deepEqual(spots.LINES.map(l => l.text), doc);
  for (const l of spots.LINES) { if (l.place) assert.ok(l.text.includes(l.place), l.text); if (l.off) assert.ok(l.why); }
  assert.deepEqual(spots.LINES.map((l, i) => (l.off ? i + 1 : 0)).filter(Boolean), [21, 28, 30]);
});
void test('地名與地圖一致；座標站得到、和整張圖連著、從觀看點直直走得到', () => {
  const names = JSON.parse(readFileSync(join(ROOT, 'public/ro/data/map-names.json'), 'utf8')).entries;
  const BELONG = { 艾爾貝塔: /艾爾貝塔/, 龜島: /烏龜島/, 普隆德拉: /普隆德拉/, 斐揚: /斐揚/, 夢羅克: /夢羅克|蘇克拉特沙漠/, 吉芬: /吉芬/, 艾音布羅克: /艾音布羅克/, 姜餅城: /薑餅城/, 龍之城: /龍之城/, 崑崙: /崑崙/, 汶巴拉: /汶巴拉/ };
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
    if (s.focus) assert.ok(!g.walk[i(s.focus)], '海上的點本來就站不到');
  }
});
void test('小地圖標示：發布後到解除前才標、照地圖挑、每種都有圖示；點了把觀看點交出去，沒接就不動', () => {
  const e = month(events, STARTS[0]).find(x => x.phases.announce > STARTS[0]), p = e.phases, ids = (t, map) => marks.marksAt(t, map).map(m => m.id);
  assert.ok(!ids(p.announce - 1).includes(e.id) && ids(p.announce).includes(e.id) && ids(p.clear - 1, e.map).includes(e.id) && !ids(p.clear).includes(e.id) && !ids(p.peak, 'g8l_hub').length);
  const m = marks.marksAt(p.peak, e.map).find(x => x.id === e.id), went = []; assert.ok(m.pulse && m.color.startsWith('#') && m.label.includes(e.name)); assert.deepEqual(marks.markPoint({ x: 49.5, y: 24.5 }, { width: 100, height: 100 }), { left: 0.5, top: 0.75 });
  assert.equal(marks.pressMark(m, p.peak), false); assert.equal(marks.pressMark(m, p.peak, to => went.push(to)), true); assert.equal(marks.pressMark(m, p.clear, to => went.push(to)), false); assert.deepEqual(went, [{ map: e.map, x: e.view.x, y: e.view.y }]);
  assert.deepEqual(Object.keys(spots.KINDS).filter(k => spots.KINDS[k].unseen).sort(), ['ashfall', 'fireflies', 'fog', 'hail', 'heatwave', 'mirage', 'noctiluca', 'typhoon']); // 工作單：沒有畫面的先不排
  assert.equal(spots.shownText('姜餅城一帶'), '薑餅城一帶'); // 畫面上的城名照遊戲
  for (const kind of Object.keys(spots.KINDS)) assert.match(marks.markIcon(kind), /<path d="M[^"]+"/, kind);
});

// ── 改壞 ──
const EV = 'odin-weather-events.mjs', SP = 'odin-weather-spots.mjs';
const MUTANTS = [
  ['schedule', EV, 'peak + length + TIMES.fade * MIN <= start + CYCLE', 'peak + length <= start + CYCLE + 60 * MIN', '事件超出自己那一輪'],
  ['schedule', EV, 'lead: Object.freeze([30, 60])', 'lead: Object.freeze([20, 60])', '太晚預報'],
  ['schedule', EV, 'others.some(o => (o.map === map || o.place === place) && overlap(o.phases, time)) || ', '', '同一個地方同時兩件事'],
  ['variety', EV, '&& !KINDS[k].unseen)', "&& !KINDS[k].unseen && k !== 'thunder')", '漏排一種'],
  ['variety', EV, ' && !KINDS[k].unseen', '', '沒有畫面的也排'],
  ['places', SP, ".filter(p => PLACES[p]?.some(s => !s.todo))", '', '待補座標被排到'],
  ['places', EV, '.filter(s => !s.todo)', '', '待補座標被挑到'],
  ['words', EV, 'if (line.off || ', 'if (', '停用的台詞被念'],
  ['words', EV, "if (line.when === 'eight')", 'if (false)', '不是八點也說八點'],
  ['words', EV, "return evening(ms) === evening(peak) && inHours(peak, KINDS.noctiluca.hours);", 'return true;', '不同晚也說今晚'],
  ['words', EV, "if (K.after !== 'rain') return true;", 'return true;', '沒下雨也有彩虹'],
  ['words', EV, 'K.hours && !(', 'false && !(', '白天有流星雨'],
  ['hosts', EV, 'if (h !== before && mod(h + reach, HOSTS) !== after) return h;', 'return h;', '兩輪接頭同一位'],
];
void test('改壞任何一條規則，檢查會變紅', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weather-mutants-'));
  try {
    for (const [i, [check, file, from, to, why]] of MUTANTS.entries()) {
      const home = mkdtempSync(join(dir, `${i}-`)); for (const f of [EV, SP, 'odin-gfx-sky.mjs']) copyFileSync(join(DASH, f), join(home, f));
      const source = readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n'); assert.equal(source.split(from).length, 2, `${why}：原文要剛好一處`);
      writeFileSync(join(home, file), source.replace(from, () => to));
      const load = f => import(pathToFileURL(join(home, f)).href), mutant = { E: await load(EV), S: spots }; assert.throws(() => CHECKS[check](mutant), undefined, `活著的改壞：${why}`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
