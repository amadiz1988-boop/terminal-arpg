// G8L-211 crash-report：中控指令 scripts/player-crash-report.mjs（只讀既有滾動檔與 dashboard 啟動紀錄，不連線、不對外發送）。
// 期望值出處：g211-crash-report prompt.txt d～f（--new 只列上次之後的新增真人、同類＝裝置＋模式＋地圖合併附次數、沒有新增不輸出 exit 0、--state 存位置；
// 可能原因四條＋原因不明不硬猜；對照同時段伺服器重啟與部署；--days N 依裝置／模式／地圖分組、排除測試）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { main, causesOf, CAUSES, tapReport } from './player-crash-report.mjs';

const T0 = Date.parse('2026-12-17T10:00:00Z');
const tick = (i, extra = {}) => ({ kind: 'tick', t: T0 + i * 10000, fps: 50, worstMs: 40, map: 'prt_fild08', mode: 'hunt', tex: 100, buf: 50, ...extra });
const crash = ({ at = T0, rows = [tick(0), tick(1)], os = 'ios', ...extra } = {}) => ({ actionId: 'immersive_hunt_diag', timestamp: at, unclean: true, rows, dev: { os, browser: 'Safari', ver: 18, home: true },
  deploymentId: 'web-x', at, charId: 150001, isTest: false, testUa: false, ...extra });
const room = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'crash-report-'));
  return { dir, state: path.join(dir, 'state.json'), add: (...lines) => appendFileSync(path.join(dir, 'web-experience-telemetry-2026-12-17.ndjson'), lines.map(l => (typeof l === 'string' ? l : JSON.stringify(l)) + '\n').join('')),
    restart: (ms, name = 'x') => writeFileSync(path.join(dir, `20261217-000000-000-${name}.out.log`), `${JSON.stringify({ event: 'dashboard_startup_timing', stage: 'preload_start', at: new Date(ms).toISOString() })}\nRO multiplayer dashboard listening\n`),
    run(...argv) { const out = []; const rc = main([...argv, '--dir', dir], { print: l => out.push(l), now: T0 + 3600000 }); return { rc, out }; }, done: () => rmSync(dir, { recursive: true, force: true }) };
};

void test('--new: only real players\' new suspected crashes; tests (is_test, G211TEST browser) and normal ends are not listed; nothing new prints nothing and exits 0', () => {
  const r = room();
  try {
    assert.deepEqual(r.run('--new', '--state', r.state), { rc: 0, out: [] }, 'no file content yet');
    r.add(crash(), crash({ at: T0 + 1, isTest: true }), crash({ at: T0 + 2, testUa: true }), crash({ at: T0 + 3, unclean: false }), '{not json', { actionId: 'minimap_marker_update' });
    const first = r.run('--new', '--state', r.state);
    assert.equal(first.rc, 0); assert.equal(first.out.length, 1); assert.match(first.out[0], /^\[疑似當機\] iOS・狩獵・prt_fild08 ×1（Safari 18 主畫面；/);
    assert.deepEqual(JSON.parse(readFileSync(r.state, 'utf8')), { at: T0 }, 'the place it read up to');
    assert.deepEqual(r.run('--new', '--state', r.state).out, [], 'seen: not again');
    r.add(crash({ at: T0 + 5, isTest: true }));
    assert.deepEqual(r.run('--new', '--state', r.state).out, [], 'a new test crash alone: nothing');
    r.add(crash({ at: T0 + 10, os: 'android' }));
    const next = r.run('--new', '--state', r.state).out;
    assert.equal(next.length, 1); assert.match(next[0], /Android・狩獵・prt_fild08 ×1/);
    assert.throws(() => r.run('--new'), /--state/);
  } finally { r.done(); }
});

void test('--new: the same kind (device + mode + map) is one line with the count; another map, mode or device is another line', () => {
  const r = room();
  try {
    const on = (map, mode) => [tick(0, { map, mode }), tick(1, { map, mode })];
    r.add(crash({ at: T0 }), crash({ at: T0 + 1 }), crash({ at: T0 + 2, rows: on('gef_fild01', 'hunt') }), crash({ at: T0 + 3, rows: on('prt_fild08', 'immersive') }), crash({ at: T0 + 4, os: 'desktop' }));
    const out = r.run('--new', '--state', r.state).out;
    assert.deepEqual(out.map(l => l.match(/^\[疑似當機\] (\S+) ×(\d+)/).slice(1).join(' ')), ['iOS・狩獵・prt_fild08 2', 'iOS・狩獵・gef_fild01 1', 'iOS・沉浸・prt_fild08 1', '桌機・狩獵・prt_fild08 1']);
  } finally { r.done(); }
});

void test('causes: one sample each (resources not freed, display memory, too heavy, program error) and unknown when nothing fits', () => {
  const steady = [tick(0), tick(1), tick(2), tick(3)];
  const samples = {
    資源沒清: [tick(0, { tex: 100 }), tick(1, { tex: 140 }), tick(2, { tex: 180 }), tick(3, { tex: 230 })],
    顯示記憶體不足: [...steady, { kind: 'lost', t: T0 + 40000 }],
    畫面太重: [tick(0, { fps: 60 }), tick(1, { fps: 58 }), tick(2, { fps: 20, worstMs: 400 }), tick(3, { fps: 8, worstMs: 3100 }), tick(4, { fps: 5, worstMs: 900 })],
    程式錯誤: [...steady, { kind: 'error', t: T0, msg: "Cannot read properties of null (reading 'x')", file: 'odin-hunt-stage.mjs' }],
  };
  assert.deepEqual(CAUSES.map(([name]) => name).sort(), Object.keys(samples).sort(), 'every rule has a sample');
  for (const [name, rows] of Object.entries(samples)) assert.deepEqual(causesOf(rows).map(([n]) => n), [name], name);
  assert.match(causesOf(samples.畫面太重)[0][1], /幀率 60→5、最長一幀 3100 ms/);
  assert.match(causesOf(samples.程式錯誤)[0][1], /reading 'x'.*odin-hunt-stage\.mjs/);
  assert.match(causesOf(samples.資源沒清)[0][1], /貼圖 100→230/);
  assert.deepEqual(causesOf(steady), [], 'steady: no cause');
  // near misses: one dip, a fall without a long frame, a long frame without a fall, a rise then a fall, too few rows
  assert.deepEqual(causesOf([tick(0, { tex: 100 }), tick(1, { tex: 140 }), tick(2, { tex: 120 }), tick(3, { tex: 150 })]), []);
  assert.deepEqual(causesOf([tick(0, { fps: 60 }), tick(1, { fps: 20, worstMs: 900 }), tick(2, { fps: 20 }), tick(3, { fps: 20 })]), []);
  assert.deepEqual(causesOf([tick(0, { fps: 60 }), tick(1, { fps: 50, worstMs: 3000 }), tick(2), tick(3)]), []);
  assert.deepEqual(causesOf([tick(0, { tex: 100 }), tick(1, { tex: 140 })]), []);
  assert.deepEqual(causesOf([tick(0), { kind: 'error', t: T0, msg: 'ResizeObserver loop completed with undelivered notifications.' }]), [], 'the browser says that to itself: not a cause');
  assert.deepEqual(causesOf([tick(0, { fps: 60 }), tick(1, { fps: 5, worstMs: 3000 })]), [], 'nothing before the last rows to compare with');
  const r = room();
  try {
    r.add(crash({ rows: steady }));
    assert.match(r.run('--new', '--state', r.state).out[0], /可能原因：原因不明/);
  } finally { r.done(); }
});

void test('a server restart (deploys restart it too) within 2 minutes of the crash\'s last row is marked; one further away is not', () => {
  const r = room();
  try {
    r.restart(T0 + 10000 + 60000, 'near'); r.restart(T0 + 10000 + 10 * 60000, 'far'); writeFileSync(path.join(r.dir, 'broken.out.log'), 'not json');
    r.add(crash());
    const [line] = r.run('--new', '--state', r.state).out;
    assert.match(line, /同時段伺服器重啟／部署：12\/17\s18:01$/); // T0 + 70 s in Taipei
  } finally { r.done(); }
});

void test('--days N: the real suspected crashes of the last N days, grouped, tests left out', () => {
  const r = room();
  try {
    assert.deepEqual(r.run('--days', '1').out, ['最近 1 天沒有真人疑似當機']);
    r.add(crash({ at: T0 - 3 * 86400000 }), crash({ at: T0 }), crash({ at: T0 + 1 }), crash({ at: T0 + 2, isTest: true }), crash({ at: T0 + 3, testUa: true }));
    const out = r.run('--days', '1').out;
    assert.equal(out[0], '最近 1 天真人疑似當機 2 次：'); assert.equal(out.length, 2); assert.match(out[1], /iOS・狩獵・prt_fild08 ×2/);
    assert.match(r.run('--days', '7').out[1], /×3/);
    for (const bad of [[], ['--days'], ['--days', '0'], ['--days', 'x']]) assert.throws(() => r.run(...bad), /用法/);
  } finally { r.done(); }
});

test('--level：平衡器每次升降一行：哪級到哪級、原因、毫秒、是否在載圖、怪數、全螢幕、抬頭；正常離開送來的也列、測試帳號標出來；不混進當機報表', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'crash-level-')), up = { kind: 'level', t: T0, up: 41.2, was: 0, lv: 4, step: 'slow', avgMs: 38.4, load: 1, mobs: 0, full: 1, look: 1, map: 'g8l_hub', mode: 'explore' };
  try {
    writeFileSync(path.join(dir, 'web-experience-telemetry-1.ndjson'), [{ actionId: 'immersive_hunt_diag', at: T0 + 1000, unclean: false, charId: 7, dev: { os: 'ios', browser: 'Safari', ver: 18 }, rows: [up, { kind: 'strike', t: T0, snd: 'draw:1/1' }] }, { actionId: 'immersive_hunt_diag', at: T0 + 2000, unclean: false, isTest: true, charId: 8, rows: [{ kind: 'level', t: T0, lv: 1 }] }].map(l => JSON.stringify(l)).join('\n'));
    const out = []; assert.equal(main(['--level', '--days', '1', '--dir', dir], { print: l => out.push(l), now: T0 + 120000 }), 0); assert.equal(out.length, 2); assert.match(out[0], /角色 7 iOS Safari 18｜開頁後 41\.2 秒 g8l_hub（探索、全螢幕、抬頭）第 0 → 4 級：一秒平均太慢，平均 38\.4 毫秒，還在載圖，怪 0 隻$/); assert.match(out[1], /角色 8（測試）.*原因不明/);
    const plain = []; main(['--days', '1', '--dir', dir], { print: l => plain.push(l), now: T0 + 120000 }); assert.deepEqual(plain, ['最近 1 天沒有真人疑似當機']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('tapReport：各玩法、樣式、速度分開算（別的玩法沒有樣式與速度）；亂按的（差超過 250 毫秒）與 MISS 不拉歪平均，但算進命中率；沒有紀錄、看不懂的略過', () => {
  assert.deepEqual(tapReport([undefined, ':', 'ring-disc-slow-word:', 'x']), []); const list = tapReport(['ring-disc-slow-word:perfect-50 perfect-30 miss', 'ring-iris-slow-ink:great-100 good400', 'ring-disc-fast-ink:perfect0']); assert.equal(list[0], '抓節奏 全部：6 下、命中 83%、平均 -45、中位 -30 毫秒（負＝早）'); assert.ok(list.includes('抓節奏 速度 slow：5 下、命中 80%、平均 -60、中位 -50 毫秒（負＝早）') && list.includes('抓節奏 樣式 iris：2 下、命中 100%、平均 -100、中位 -100 毫秒（負＝早）') && list.includes('抓節奏 速度 fast：1 下、命中 100%、平均 0、中位 0 毫秒（負＝早）')); assert.deepEqual(tapReport(['slide:good40']), ['抓節奏 全部：1 下、命中 100%、平均 40、中位 40 毫秒（負＝早）', '抓節奏 玩法 slide：1 下、命中 100%、平均 40、中位 40 毫秒（負＝早）']);
});
test('--strike：斷界每一刀的聲音紀錄，一刀一行；正常離開送來的也列、測試帳號標出來；不混進當機報表（R42-3）', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'strike-report-')), snd = 'draw:1/1~0.41 cut:0/1-gonex1', row = { kind: 'strike', t: T0, snd };
  try {
    writeFileSync(path.join(dir, 'web-experience-telemetry-1.ndjson'), [crash({ rows: [row, tick(0)], charId: 7 }), crash({ unclean: false, rows: [{ ...row, t: T0 + 60000 }], charId: 8, isTest: true }), crash({ unclean: false, rows: [{ ...row, t: T0 - 9 * 86400000 }] })].map(l => JSON.stringify(l)).join('\n'));
    const out = []; assert.equal(main(['--strike', '--days', '1', '--dir', dir], { print: l => out.push(l), now: T0 + 120000 }), 0); assert.equal(out.length, 2); assert.match(out[0], /角色 7 iOS Safari 18｜draw:1\/1~0\.41 cut:0\/1-gonex1$/); assert.match(out[1], /角色 8（測試）/);
    const crashes = []; main(['--days', '1', '--dir', dir], { print: l => crashes.push(l), now: T0 + 120000 }); assert.match(crashes[0], /疑似當機 1 次/, '正常離開的不算當機');
    // 抓節奏（g211-strike-timing R7）：每一刀後面接上每一下差幾毫秒，最後是真人的平均（測試帳號不算進平均）
    writeFileSync(path.join(dir, 'web-experience-telemetry-1.ndjson'), [crash({ rows: [{ ...row, tap: 'ring-disc-slow-word:miss-700 perfect-20' }], charId: 7 }), crash({ rows: [{ ...row, tap: 'ring-ring-fast-ink:good300 great-100' }], charId: 8, isTest: true })].map(l => JSON.stringify(l)).join('\n')); const taps = []; main(['--strike', '--days', '1', '--dir', dir], { print: l => taps.push(l), now: T0 + 120000 });
    assert.match(taps[0], /gonex1｜ring-disc-slow-word:miss-700 perfect-20$/); assert.match(taps[1], /（測試）.*｜ring-ring-fast-ink:good300 great-100$/); assert.deepEqual(taps.slice(2), ['抓節奏 全部：2 下、命中 50%、平均 -20、中位 -20 毫秒（負＝早）', '抓節奏 樣式 disc：2 下、命中 50%、平均 -20、中位 -20 毫秒（負＝早）', '抓節奏 玩法 ring：2 下、命中 50%、平均 -20、中位 -20 毫秒（負＝早）', '抓節奏 速度 slow：2 下、命中 50%、平均 -20、中位 -20 毫秒（負＝早）']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
