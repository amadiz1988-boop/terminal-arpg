// G8L-211 leak-guard：上線班現場檢查（由 g211-mem-growth tools/mem15.mjs 收成）。手機條件（390×844、觸控、DPR 3、Android UA）登入正式頁，
// 自動狩獵＋奧丁之眼 DUR 秒（預設 300），每 30 秒先 GC 再取樣 scripts/lib/leak-probe.mjs 的存活數與 JS heap，算每分鐘增量（最小平方法，去掉第 1 分鐘開場），
// 對門檻印「通過／不通過」（不通過退出碼 1）。只量測：產品碼不改；跑完停狩獵、送回開始的地圖，瀏覽器關掉（只關自己開的）。
// 用法：node scripts/g211-leak-field-check.mjs
//   CHAR（預設 150132；150069／150040／150160／150154 拒跑；先查 DB 確認 is_test）、DUR、SITE（預設 https://play.g8land.com）、GL=d3d11|sw、
//   BUNDLE=<odin-rbl-stage.js>（正式頁其餘照舊、只換打包檔；拿舊打包檔驗證會不通過）、OUT（結果目錄）、
//   ACCOUNTS（測試帳號檔，預設 ~/.ro-secrets/test-accounts-20261015.json；只讀該角色帳號，不印）、DB_SELECT（唯讀查詢 ps1）。
// 門檻（每分鐘）出處：#893 修後 mem15 實測（g211-mem-growth REPORT：改後貼圖 -29～+11 張/分、shader 0；改前 +147～+169 張/分、shader +7.8 個/分）
// 與本檔 12/17 實測（150132、prt_fild08、d3d11、5 分）：本分支打包檔 貼圖 +36.2／分、shader 0、heap 0 → 通過；#893 前打包檔（d4e1d4281）貼圖 +146.4／分 → 不通過。
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { leakProbe } from './lib/leak-probe.mjs';

export const LIMITS = { tex: 60, buf: 60, prog: 2, sh: 2, listener: 5, interval: 2, heapMB: 1.5 };
const env = process.env, SITE = env.SITE || 'https://play.g8land.com', CHAR = Number(env.CHAR || 150132), DUR = Number(env.DUR || 300), GL = env.GL || 'd3d11';
const OUT = env.OUT || join(process.cwd(), `leak-field-${Date.now()}`), UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 G211TEST-leak-guard';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 每分鐘增量：最小平方法斜率（t 秒 → 每分）
export function perMinute(points) {
  const n = points.length; if (n < 2) return 0;
  const mt = points.reduce((a, [t]) => a + t, 0) / n, mv = points.reduce((a, [, v]) => a + v, 0) / n;
  const num = points.reduce((a, [t, v]) => a + (t - mt) * (v - mv), 0), den = points.reduce((a, [t]) => a + (t - mt) ** 2, 0);
  return den ? num / den * 60 : 0;
}
// samples：[{ t, heapMB, live }]；回傳每項 { rate, limit, ok }，timer＝interval（setTimeout／rAF 待觸發數只列出不判定）
export function judge(samples, limits = LIMITS) {
  const use = samples.filter(s => s.t >= 60), rows = {};
  for (const k of ['tex', 'buf', 'prog', 'sh', 'listener', 'interval', 'timeout', 'raf', 'canvas', 'heapMB']) {
    const rate = +perMinute(use.map(s => [s.t, k === 'heapMB' ? s.heapMB : (s.live?.[k] || 0)])).toFixed(2);
    rows[k] = { rate, limit: limits[k] ?? null, ok: limits[k] === undefined || rate <= limits[k] };
  }
  return rows;
}

async function main() {
  if ([150069, 150040, 150160, 150154].includes(CHAR)) throw Error('FORBIDDEN_CHAR');
  fs.mkdirSync(OUT, { recursive: true });
  const R = { CHAR, DUR, GL, SITE, bundle: env.BUNDLE || null, startedAt: new Date().toISOString(), samples: [], ev: { crash: 0, pageErr: [] } };
  // is_test 確認（唯讀 SELECT）
  const sql = join(OUT, 'q.sql'), tsv = join(OUT, 'is-test.tsv');
  fs.writeFileSync(sql, `SELECT c.account_id,c.char_id,c.last_map,c.last_x,c.last_y,f.is_test FROM \`char\` c JOIN web_account_flags f ON f.account_id=c.account_id WHERE c.char_id=${CHAR};\n`);
  execFileSync('powershell', ['-NoProfile', '-File', env.DB_SELECT || 'E:/codex-task-data/g211-deploy-1104c/scripts/db-select.ps1', '-Sql', sql, '-Out', tsv]);
  const row = fs.readFileSync(tsv, 'utf8').split('\n').map(l => l.split('\t')).find(c => Number(c[1]) === CHAR);
  if (!row || row[5]?.trim() !== '1') throw Error('NOT_IS_TEST');
  const accountId = Number(row[0]); R.dbStart = { map: row[2], x: +row[3], y: +row[4] };
  const doc = JSON.parse(fs.readFileSync(env.ACCOUNTS || join(homedir(), '.ro-secrets/test-accounts-20261015.json'), 'utf8'));
  const acc = (doc.accounts ?? doc).find(a => Number(a.accountId ?? a.account_id) === accountId); if (!acc) throw Error('NO_CRED');
  const glArgs = GL === 'sw' ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] : ['--use-gl=angle', '--use-angle=' + GL, '--enable-gpu', '--ignore-gpu-blocklist'];
  const browser = await chromium.launch({ headless: true, args: ['--disable-quic', '--mute-audio', ...glArgs] });
  // 記自己開的瀏覽器 PID（本程序的子程序），只收它
  R.browserPid = Number(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid}" | Where-Object Name -like '*chrom*' | Select-Object -First 1).ProcessId`], { encoding: 'utf8' }).trim()) || null;
  console.log('browser pid', R.browserPid);
  let page, hunting = false, t0 = 0;
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, userAgent: UA });
    if (env.BUNDLE) { const body = fs.readFileSync(env.BUNDLE);
      await ctx.route(u => u.pathname.endsWith('/odin-rbl-bundle/odin-rbl-stage.js'), route => route.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'cache-control': 'no-store' }, body })); }
    await ctx.addInitScript(leakProbe);
    await ctx.addInitScript(() => { window.__sv = { pos: null };
      (function w() { const SD = window.StateDelta; if (!SD?.StateEventSource) return setTimeout(w, 50); const P = SD.StateEventSource.prototype, E = P.emit;
        P.emit = function (t, e) { try { if (t === 'full' || t === 'delta') { const f = JSON.parse(String(e?.data ?? ''))?.f; if (f && (f.map !== undefined || f.x !== undefined)) { const p = window.__sv.pos || {}; window.__sv.pos = { map: f.map ?? p.map, x: f.x ?? p.x, y: f.y ?? p.y }; } } } catch { } return E.apply(this, arguments); }; })(); });
    page = await ctx.newPage();
    page.on('crash', () => { R.ev.crash++; });
    page.on('pageerror', e => R.ev.pageErr.length < 50 && R.ev.pageErr.push(String(e).slice(0, 200)));
    const lr = await ctx.request.post(SITE + '/api/account', { data: { username: acc.username, password: acc.password }, headers: { origin: SITE } });
    if (lr.status() !== 200) throw Error('LOGIN_API_' + lr.status());
    const cdp = await ctx.newCDPSession(page); await cdp.send('Performance.enable');
    await page.goto(SITE + '/?splash=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => { const g = document.querySelector('#game'), b = document.querySelector('#selectEnter'); return (g && !g.classList.contains('hidden') && g.offsetParent !== null) || (b && b.offsetParent !== null); }, null, { timeout: 300000 });
    if (!(await page.locator('#game').isVisible())) { const sel = page.locator(`[data-char-id="${CHAR}"]`); if (await sel.count()) await sel.first().click().catch(() => { });
      await page.waitForFunction(() => !document.querySelector('#selectEnter')?.disabled, null, { timeout: 15000 }); await page.locator('#selectEnter').click({ timeout: 120000 }); }
    await page.waitForFunction(() => /\(\d+, \d+\)/.test(document.querySelector('#location')?.textContent ?? ''), null, { timeout: 120000 });
    await page.evaluate(() => document.querySelector('[data-tab="hunt"]')?.click()); await sleep(2500);
    const pos = () => page.evaluate(() => window.__sv.pos).catch(() => null);
    for (let k = 0; k < 120 && !(await pos())?.x; k++) await sleep(500);
    R.start = await pos(); if (!R.start?.map) throw Error('NO_START_POS');
    const post = (url, body) => page.evaluate(async ({ url, body }) => { const id = crypto.randomUUID(); try { await api(url, { method: 'POST', command: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, commandId: id, requestId: id }) }); return { ok: true }; } catch (e) { return { ok: false, code: String(e?.code ?? e?.message ?? '').slice(0, 100) }; } }, { url, body });
    hunting = (await post('/api/automation', { action: 'start' })).ok; console.log('hunt start', hunting);
    for (let i = 0; i < 90; i++) { const p = await pos(); if (p?.map && p.map !== R.start.map && p.map !== 'g8l_hub') break; await sleep(1000); }
    const eye = () => page.evaluate(() => !!document.querySelector('.combat-window')?.classList.contains('odin-eye-full')).catch(() => false);
    const openEye = async () => { for (let k = 0; k < 4 && !(await eye()); k++) { await page.evaluate(() => document.getElementById('odinEyeToggle')?.click()); await sleep(6000); } };
    await sleep(8000); await openEye();
    t0 = Date.now(); let next = 0;
    while ((Date.now() - t0) / 1000 <= DUR) {
      const t = Math.round((Date.now() - t0) / 1000);
      if (t >= next) { next += 30;
        await cdp.send('HeapProfiler.collectGarbage').catch(() => { }); await sleep(300);
        const m = await cdp.send('Performance.getMetrics').catch(() => null);
        const snap = await page.evaluate(() => window.__leak?.snapshot()).catch(() => null);
        const s = { t, heapMB: +((m?.metrics.find(x => x.name === 'JSHeapUsedSize')?.value ?? 0) / 1048576).toFixed(1), live: snap?.live ?? {}, frames: snap?.made?.raf ?? 0, map: (await pos())?.map };
        R.samples.push(s); console.log('S', t, 'heap', s.heapMB, JSON.stringify(s.live));
        // 量到的要是「正在玩」：被其他視窗接管或畫面停住（rAF 沒在跑）＝這次無效，不能當通過
        if (await page.evaluate(() => /其他視窗接管/.test(document.body.innerText)).catch(() => false)) throw Error('TAKEN_OVER：角色被其他視窗接管（有人同時在用這個角色），這次無效');
        if (R.samples.length > 1 && s.frames - R.samples.at(-2).frames < 30) throw Error('STALLED：30 秒內畫面幾乎沒有更新，這次無效'); }
      if (R.ev.crash) throw Error('CRASH');
      if (!(await eye())) await openEye();
      await sleep(2000);
    }
    R.siteEnd = await page.evaluate(() => window.__leak?.site).catch(() => null);
  } catch (e) { R.error = String(e?.stack ?? e).slice(0, 600); console.log('ERROR', R.error); }
  finally {
    try { if (page && hunting && !R.ev.crash) { // 停狩獵、送回開始的地圖
      const post = (url, body) => page.evaluate(async ({ url, body }) => { const id = crypto.randomUUID(); try { await api(url, { method: 'POST', command: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, commandId: id, requestId: id }) }); return 'ok'; } catch (e) { return String(e?.code ?? e?.message).slice(0, 60); } }, { url, body });
      R.restore = [await post('/api/automation', { action: 'stop' })]; await sleep(10000);
      for (let k = 0; k < 4; k++) { const p = await page.evaluate(() => window.__sv.pos).catch(() => null); if (p?.map === R.dbStart.map) break;
        const r = await post('/api/world-map-teleport', { mapId: R.dbStart.map }); R.restore.push(r); await sleep(/COOLDOWN/.test(r) ? 65000 : 15000); }
      R.endPos = await page.evaluate(() => window.__sv.pos).catch(() => null); } } catch (e) { R.restoreErr = String(e).slice(0, 200); }
    await browser.close().catch(() => { });
  }
  const rows = judge(R.samples), pass = !R.error && R.samples.length >= 4 && Object.values(rows).every(r => r.ok);
  R.rows = rows; R.pass = pass; R.endedAt = new Date().toISOString();
  fs.writeFileSync(join(OUT, 'result.json'), JSON.stringify(R, null, 1));
  console.log('項目｜每分鐘增量｜門檻');
  const name = { tex: '貼圖', buf: '緩衝', prog: 'program', sh: 'shader', listener: '監聽器', interval: '計時器 setInterval', timeout: '待觸發 setTimeout', raf: '待觸發 rAF', canvas: '畫布', heapMB: 'JS heap MB' };
  for (const [k, r] of Object.entries(rows)) console.log(`${name[k]}｜${r.rate >= 0 ? '+' : ''}${r.rate}｜${r.limit ?? '只列出'}${r.ok ? '' : '  ← 超過'}`);
  console.log(pass ? '通過' : `不通過${R.error ? '（' + R.error.split('\n')[0] + '）' : ''}`, '結果', join(OUT, 'result.json'));
  process.exitCode = pass ? 0 : 1;
}
if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('g211-leak-field-check.mjs')) await main();
