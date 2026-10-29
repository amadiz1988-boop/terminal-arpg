import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defaultCanonicalConfig } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { m1ConfigExecutionCapabilities } from '../ops/ro-stack/dashboard/config-capabilities.mjs';

// Local presentation fixtures only. No Dashboard, database, or runtime proxy.
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright');
const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(root, '.local/krm-final-integration/ia');
const baselineHtml=execFileSync('git',['show','ca626aa0:ops/ro-stack/dashboard/index.html'],{cwd:root,encoding:'utf8'});
const currentHtml=await readFile(resolve(root,'ops/ro-stack/dashboard/index.html'),'utf8');
const taskSection=text=>text.replaceAll('\r\n','\n').match(/<section id="quests"[\s\S]*?(?=<section id=")/)[0];
assert.equal(taskSection(currentHtml),taskSection(baselineHtml),'TASK_PAGE_UNCHANGED');
const taskHash=createHash('sha256').update(taskSection(currentHtml)).digest('hex');
const baselineStyles=execFileSync('git',['show','ca626aa0:ops/ro-stack/dashboard/styles.css'],{cwd:root});
await mkdir(output, { recursive: true });
const character = { charId: 1, name: 'UI Preview', classId: 6, sex: 'M', hair: 1,
  hairColor: 0, baseLevel: 56, jobLevel: 9, baseExp: 1200, jobExp: 340,
  zeny: 35000, str: 20, agi: 50, vit: 10, int: 5, dex: 25, luk: 1,
  hp: 860, maxHp: 1000, sp: 120, maxSp: 200, map: 'prt_fild08', x: 317, y: 273,
  weight: 120, maxWeight: 2000, skills: [], equipment: [] };
const account = { username: 'isolated_ui_preview', characterId: 1,
  characterName: character.name, ...character };
const live = { ...character, jobId: 6, playerX: 317, playerY: 273,
  mapWidth: 400, mapHeight: 400, monsters: [], players: [], inventory: [],
  controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', resident: true,
  runtimePhase: 'AUTO_FARM', domainRevisions: {} };
const state = { account, character, derived: live, running: true,
  combatStream: { enabled: true, eligible: true },
  startedAt: Date.now() - 61000, endedAt: null, kills: 12, deaths: 0,
  baseExpGained: 1240, jobExpGained: 630, inventory: [], equipment: [],
  world: { online: true, onlinePlayers: 1 },
  grindTarget: { mapId: 'prt_fild08', name: '普隆德拉原野 08' },
  items: ['傑勒比結晶', '黏稠液體', '紅色藥草', '綠色藥草', '蘋果', '空瓶', '羽毛', '柔毛', '鐵礦石']
    .map((name, i) => ({ name, amount: i + 1 })) };
const execution = { editable: true, capabilities: m1ConfigExecutionCapabilities(true, true) };
const config = defaultCanonicalConfig(1);
const unknownApis = new Set();
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.png': 'image/png',
  '.webp': 'image/webp', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if(path==='/__baseline_styles.css'){res.writeHead(200,{'content-type':'text/css'});res.end(baselineStyles);return;}
  const json = (body, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  };
  if (path.startsWith('/api/')) {
    if (path === '/api/health') return json({ ok: true });
    if (path === '/api/session') return json({ account, character, equipment: [] });
    if (path === '/api/state') return json(state);
    if (path === '/api/combat-snapshot') return json({ cursor: 0, combatRevision: 1,
      combatStream: state.combatStream, live });
    if (path === '/api/combat-stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      res.write('event: ready\ndata: {"cursor":0,"combatRevision":1}\n\n');
      const timer = setTimeout(() => res.write('event: combat_delta\ndata: ' + JSON.stringify({
        eventId: 'isolated-preview-1', characterId: 1, fromCursor: 0, cursor: 1,
        combatRevision: 1, timestamp: Date.now() - 25, live,
        lines: ['攻擊 波利，造成 128 傷害', '獲得 Base EXP 54 / Job EXP 32', '撿取 紅色藥草 x1'],
      }) + '\n\n'), 100);
      res.on('close', () => clearTimeout(timer));
      return;
    }
    if (path === '/api/config') return json({ config, execution, source: 'canonical' });
    if (path === '/api/preferences') return json({ preferences: { muted: true, petEnabled: false } });
    if (path === '/api/ro-assets') return json({ version: 'isolated-preview', indexes: {} });
    if (path === '/api/status-reset-info') return json({ stat: { remainingSeconds: 0 }, skill: { remainingSeconds: 0 } });
    if (path === '/api/web-presence' || path === '/api/web-experience/telemetry') return json({ ok: true });
    if (path === '/api/events') return json({ cursor: 1, reset: true,
      lines: ['[10:24:01] 攻擊 波利，造成 128 傷害', '[10:24:02] 獲得 Base EXP 54 / Job EXP 32', '[10:24:03] 撿取 紅色藥草 x1'],
      live, interest: 'COMBAT_PAGE' });
    if (path === '/api/live-position') return json({ ...live, characterId: 1 });
    if (path.endsWith('/persistent-life/latest')) return json({ available: false });
    if (path.endsWith('/controller')) return json({ available: true, charId: 1,
      controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', resident: true,
      actions: { startFarm: false, stopFarm: true }, live });
    if (path === '/api/farm-map-availability') return json({ maps: [] });
    if (path === '/api/social') return json({ messages: [], players: [], cursor: 0 });
    unknownApis.add(`${req.method} ${path}`);
    return json({ error: 'isolated_preview_endpoint_not_configured' }, 404);
  }
  const relative = path === '/' ? 'ops/ro-stack/dashboard/index.html'
    : path.startsWith('/ro/') ? 'public' + path : 'ops/ro-stack/dashboard' + path;
  const file = resolve(root, '.' + sep + relative);
  if (!file.startsWith(root)) return res.writeHead(403).end();
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': (mime[extname(file)] ?? 'application/octet-stream') +
      (/\.(html|js|mjs|css|json)$/.test(file) ? '; charset=utf-8' : '') });
    res.end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}`;
let browser;
const reports = [];
try {
  browser = await chromium.launch({ channel: process.env.KRM_BROWSER_CHANNEL||'msedge', headless: true });
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const label = `${viewport.width}x${viewport.height}`;
    const page = await browser.newPage({ viewport, isMobile: viewport.width === 390,
      hasTouch: viewport.width === 390, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(url)
      ? route.continue() : route.abort());
    await page.goto(url);
    await page.locator('#characterSelectForm').waitFor({ state: 'visible' });
    await page.locator('#characterSelectForm button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('#game')?.dataset.hydrationState === 'background-ready');
    await page.locator('.config-setting-tabs').waitFor({ state: 'attached' });
    await page.waitForFunction(() => document.querySelector('#kills')?.textContent === '12');
    await page.waitForFunction(() => /\d+ms/.test(document.querySelector('#logLatency')?.textContent));
    const shot = async name => {
      await page.screenshot({ path: resolve(output, `${label}-${name}.png`), fullPage: false });
    };
    const align = async selector => page.locator(selector).evaluate(el => el.scrollIntoView({ block: 'start' }));
    await align('.hunt-toolbar');
    const monitor = await page.evaluate(() => {
      const rect = s => document.querySelector(s).getBoundingClientRect();
      const tops = [...document.querySelectorAll('.hunt-toolbar button')].map(e => e.getBoundingClientRect().top);
      return { active: document.querySelector('[data-subtabs="hunt"]').dataset.activeSubtab,
        sameRow: Math.max(...tops) - Math.min(...tops) < 5,
        order: rect('.combat-window').top < rect('.hunt-stats-window').top && rect('.hunt-stats-window').top < rect('.map-window').top,
        map: document.querySelector('#logMapPosition').textContent,
        latency: document.querySelector('#logLatency').textContent,
        stats: document.querySelectorAll('.hunt-stats-window .session-grid > div').length,
        loot: document.querySelectorAll('#lootSummary > div').length,
        overflow: document.documentElement.scrollWidth > innerWidth,
        logButtons: document.querySelectorAll('.log-titlebar #start, .log-titlebar #stop, .log-titlebar #openWorldMap').length,
        statsColumns: getComputedStyle(document.querySelector('.hunt-stats-window .session-grid')).gridTemplateColumns.split(' ').length,
        lootColumns: getComputedStyle(document.querySelector('#lootSummary')).gridTemplateColumns.split(' ').length };
    });
    assert.equal(monitor.active, 'monitor');
    assert.ok(monitor.sameRow && monitor.order && !monitor.overflow, JSON.stringify(monitor));
    assert.match(monitor.map, /317, 273/);
    assert.match(monitor.latency, /\d+ms/);
    assert.equal(monitor.logButtons, 0);
    assert.equal(monitor.stats, 8);
    assert.equal(monitor.loot, 9);
    assert.equal(monitor.statsColumns, viewport.width === 390 ? 4 : 8);
    assert.equal(monitor.lootColumns, viewport.width === 390 ? 3 : 8);
    await shot('monitor');
    await align('.hunt-stats-window');
    await shot('statistics-minimap');
    await page.locator('[data-subtabs="hunt"] [data-subtab="settings"]').click();
    const farmTabs = await page.locator('.config-setting-tabs button').allTextContents();
    assert.deepEqual(farmTabs, ['掛機', '戰鬥', '技能', 'HP/SP', '補給', '移動／翅膀', '恢復', '進階']);
    for (const id of ['farm', 'combat', 'skills', 'hpsp', 'supply', 'travel', 'recovery', 'advanced']) {
      await page.locator(`.config-setting-tabs [data-setting-tab="${id}"]`).click();
      assert.ok(await page.locator(`.config-panel[data-setting-tab="${id}"]:visible`).count());
      assert.equal(await page.locator(`.config-panel:not([data-setting-tab="${id}"]):visible`).count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `farm ${id} overflow`);
      await align('.hunt-toolbar');
      await shot(`farm-${id}`);
    }
    await page.locator('#topBarMore').click(); // 系統 is the 更多 menu now (G8L-211 P1-B)
    const systemTabs = await page.locator('[data-subtabs="system"] button').allTextContents();
    assert.deepEqual(systemTabs, ['聲音', '戰鬥顯示', '介面／主題', '寵物', '帳號', '伺服器']);
    for (const id of ['sound', 'combat-display', 'interface', 'pet', 'account', 'server']) {
      await page.locator(`[data-subtabs="system"] [data-subtab="${id}"]`).click();
      assert.ok(await page.locator(`#system > [data-subtab-group="${id}"]:visible`).count());
      assert.equal(await page.locator(`#system > [data-subtab-group]:not([data-subtab-group="${id}"]):visible`).count(), 0);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `system ${id} overflow`);
      if(id==='interface')await page.waitForFunction(()=>[...document.querySelectorAll('#uiTheme img')].every(i=>i.complete&&i.naturalWidth>0));
      await align('[data-subtabs="system"]');
      await shot(`system-${id}`);
    }
    await page.keyboard.press('Escape');
    await page.locator('[data-tab="hunt"]').click();
    assert.equal(await page.locator('[data-subtabs="hunt"]').getAttribute('data-active-subtab'), 'monitor');
    await page.locator('[data-tab="quests"]').click();await align('#quests');
    const taskGeometry=async()=>page.locator('#quests').evaluate(root=>{const origin=root.getBoundingClientRect();return [...root.querySelectorAll('.quest-window,.titlebar,.task-section,.task-section-title,.task-section-body')].map(el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return {rect:[r.x-origin.x,r.y-origin.y,r.width,r.height],font:s.font,padding:s.padding,display:s.display};});});
    const taskCurrent=await taskGeometry();
    await page.evaluate(()=>new Promise(resolve=>{const link=document.querySelector('link[href^="/styles.css"]');link.onload=resolve;link.href='/__baseline_styles.css';}));
    assert.deepEqual(await taskGeometry(),taskCurrent,'Task geometry changed from KRM input');
    await page.evaluate(()=>new Promise(resolve=>{const link=document.querySelector('link[href="/__baseline_styles.css"]');link.onload=resolve;link.href='/styles.css';}));
    await shot('task');
    assert.deepEqual(errors, []);
    reports.push({ viewport, monitor, farmTabs, systemTabs, taskPageUnchanged:true, taskHash, taskGeometry:taskCurrent, errors });
    await page.close();
  }
  assert.deepEqual([...unknownApis], []);
  await writeFile(resolve(output, 'report.json'), JSON.stringify({ scope: 'ISOLATED_PRESENTATION_ONLY', reports }, null, 2));
  console.log(JSON.stringify({ pass: true, output, reports }));
} catch (error) {
  for (const page of browser?.contexts().flatMap(c => c.pages()) ?? []) {
    await page.screenshot({ path: resolve(output, 'failure.png'), fullPage: true });
    console.error((await page.locator('body').innerText()).slice(0, 4000));
  }
  throw error;
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
