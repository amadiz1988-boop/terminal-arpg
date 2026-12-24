// G8L-211 crash-report：真瀏覽器「頁面程序被殺 → 重開 → 伺服器收到一筆」，WebKit 與 Chromium 各一次（prompt.txt f）。
// 頁面：真的 odin-hunt-diary.mjs 用真的 localStorage 記；重開時照 app.js reportHuntDiary 的做法取出、POST 一次（本機測試伺服器把它交給真的
// production-telemetry record 寫進 ndjson），最後用真的 scripts/player-crash-report.mjs 讀出一行。之後部署式的重新整理（location.reload）是正常離開：只送平常的格距分布（pace，
// unclean:false，9bafc86a1 起刻意送的），當機報表不多算；再開一次什麼都不送。
// 頁面程序：Chromium 用 CDP Page.crash（殺掉 renderer）；WebKit 殺自己啟動的瀏覽器底下的 WebKitWebProcess（只看自己這支 PID 的子程序，不依名稱找全機）。
// 只走 127.0.0.1（與網路無關的功能檢查，COMMON-RULES 12/06 允許）；不開 WebGL。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, webkit } from 'playwright';
import { createProductionTelemetry } from '../ops/ro-stack/web-experience/production-telemetry.mjs';
import { main } from './player-crash-report.mjs';

const DIARY = readFileSync(new URL('../ops/ro-stack/dashboard/odin-hunt-diary.mjs', import.meta.url), 'utf8');
const REGISTRY = JSON.parse(readFileSync(new URL('../ops/ro-stack/web-experience/action-registry.json', import.meta.url), 'utf8'));
const PAGE = `<!doctype html><script type="module">
import { createHuntDiary, takeHuntDiary } from '/odin-hunt-diary.mjs';
const sent = takeHuntDiary(localStorage);
window.__sent = sent ? fetch('/api/web-experience/telemetry', { method: 'POST', body: JSON.stringify({ events: [sent] }) }).then(r => r.status) : Promise.resolve(0);
const d = createHuntDiary({ storage: localStorage, snap: () => ({ map: 'prt_fild08', mode: 'hunt', gfx: 1 }) });
window.__drive = (from, to) => { d.frame(from, 16, false); for (let t = from + 16; t <= to; t += 16) d.frame(t, 16, false); };
window.__ready = true;
</script>`;

async function serve(dir, diary = DIARY) {
  const sink = createProductionTelemetry({ registry: REGISTRY, enabled: true, rollingFilePath: path.join(dir, 'web-experience-telemetry.ndjson') });
  const server = createServer((req, res) => {
    if (req.method === 'POST') {
      let body = ''; req.on('data', c => { body += c; });
      req.on('end', () => { for (const e of JSON.parse(body).events) sink.record(e, { accountId: 1, characterId: 150001, isTest: false, testUa: /G211TEST/.test(req.headers['user-agent'] ?? '') }); res.writeHead(202).end(); });
      return;
    }
    const js = req.url.startsWith('/odin-hunt-diary.mjs');
    res.writeHead(200, { 'content-type': js ? 'text/javascript' : 'text/html', 'cache-control': 'no-store' }).end(js ? diary : PAGE);
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: async () => { await sink.flush?.(true); await sink.close?.(); server.close(); } };
}
const lines = dir => readdirSync(dir).filter(n => n.startsWith('web-experience-telemetry-')).flatMap(n => readFileSync(path.join(dir, n), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)));
const open = async (context, url) => { const page = await context.newPage(); await page.goto(url); await page.waitForFunction(() => window.__ready === true); return page; };
const settle = async (dir, n) => { for (let i = 0; i < 50 && lines(dir).length < n; i++) await new Promise(ok => setTimeout(ok, 100)); }; // the sink appends on its own queue

// Kill the WebKit page process: the WebKitWebProcess children of the browser this test started (its PID), by PID.
function killWebProcess(rootPid) {
  const all = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${Number(rootPid)}" | Select-Object ProcessId,Name | ConvertTo-Json -Compress`], { encoding: 'utf8' }) || '[]');
  const web = [all].flat().filter(p => p.Name === 'WebKitWebProcess.exe').map(p => p.ProcessId);
  assert.ok(web.length > 0, 'a page process under this browser');
  for (const id of web) execFileSync('taskkill', ['/PID', String(id), '/F']);
}

const ENGINES = [
  ['chromium', async () => { const browser = await chromium.launch({ headless: true }); return { browser, close: () => browser.close(), crash: async page => { const cdp = await page.context().newCDPSession(page); void cdp.send('Page.crash').catch(() => {}); } }; }], // Page.crash never answers (the target is gone): the test waits for the crash event
  ['webkit', async () => { const server = await webkit.launchServer({ headless: true }); const browser = await webkit.connect(server.wsEndpoint()); const pid = server.process().pid;
    return { browser, close: async () => { await browser.close().catch(() => {}); await server.close(); }, crash: async () => killWebProcess(pid) }; }],
];
async function visit(name, launch, diary) {
    const dir = mkdtempSync(path.join(tmpdir(), `crash-${name}-`)), site = await serve(dir, diary), b = await launch();
    try {
      const context = await b.browser.newContext();
      const first = await open(context, site.url);
      await first.evaluate(() => window.__drive(0, 10016)); // two water-level rows, visible (iphone-hang: the first 90 s write every 5 s, was 0-20016 at 10 s)
      const crashed = new Promise(ok => first.once('crash', ok));
      await b.crash(first); await crashed;
      const second = await open(context, site.url);
      assert.equal(await second.evaluate(() => window.__sent), 202, 'the reopened page sent the last page\'s rows');
      await settle(dir, 1);
      const [line] = lines(dir);
      assert.equal(lines(dir).length, 1); assert.equal(line.unclean, true); assert.equal(line.charId, 150001); assert.equal(line.isTest, false);
      assert.deepEqual(line.rows.map(r => r.kind), ['tick', 'tick']); assert.equal(line.rows[0].map, 'prt_fild08'); assert.equal(line.dev.os, 'desktop');
      // deploy-style refresh: the page reloads itself (a navigation, pagehide) after drawing
      await second.evaluate(() => window.__drive(0, 20016));
      await Promise.all([second.waitForNavigation(), second.evaluate(() => location.reload())]);
      await second.waitForFunction(() => window.__ready === true);
      assert.equal(await second.evaluate(() => window.__sent), 202, 'a reload sends the ordinary frame spread');
      await settle(dir, 2);
      const [, normal] = lines(dir); assert.equal(normal.unclean, false, 'a reload is a normal end'); assert.deepEqual([...new Set(normal.rows.map(r => r.kind))], ['pace'], 'nothing a crash report reads');
      await second.close({ runBeforeUnload: false }); // closed the normal way
      const third = await open(context, site.url);
      assert.equal(await third.evaluate(() => window.__sent), 0, 'sent once only');
      assert.equal(lines(dir).length, 2);
      const out = []; main(['--days', '1', '--dir', dir], { print: l => out.push(l) });
      assert.match(out[1], /^\[疑似當機\] 桌機・狩獵・prt_fild08 ×1/, 'the reload is not counted as a crash'); assert.doesNotMatch(out.join(' '), /×2/);
    } finally { await b.close(); await site.close(); rmSync(dir, { recursive: true, force: true }); }
}
for (const [name, launch] of ENGINES) void test(`${name}: page process killed while visible -> reopened -> the server gets one crash line; a deploy-style reload is a normal end, the next open sends nothing`, { timeout: 180000 }, () => visit(name, launch));
void test('broken on purpose must fail: pagehide no longer marks a normal end, so a reload would count as a crash', { timeout: 180000 }, async () => {
  const broken = DIARY.replace("on(win, 'pagehide', () => { flush(); note('hide'); });", "on(win, 'pagehide', () => { flush(); });"); assert.notEqual(broken, DIARY);
  await assert.rejects(visit('chromium', ENGINES[0][1], broken), { code: 'ERR_ASSERTION', message: /a reload is a normal end/ });
});
