// Rhythm check: same server hits (500ms apart) delivered in two late batches; compares the
// accepted LOG-text path (9f6f0fc0) with the server-time path in this checkout. Isolated Chromium.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const playwright = await import(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_MODULE)).href);
const chromium = playwright.chromium ?? playwright.default.chromium;
const read = (rev, file) => rev ? execFileSync('git', ['show', rev + ':' + file], {encoding: 'utf8', maxBuffer: 16 << 20}) : fs.readFileSync(file, 'utf8');
const rift = rev => ['rift-core.js', 'rift-sources.js', 'rift-viewer.js'].map(f => read(rev, 'ops/ro-stack/dashboard/rift-viewer/' + f));
function bootstrap(rev) {
  const app = read(rev, 'ops/ro-stack/dashboard/app.js').replaceAll('\r\n', '\n');
  const renderers = app.slice(app.indexOf('function renderEventDelta('), app.indexOf('function renderGameplayLogDelta('));
  const block = app.slice(app.indexOf('// ---- 奧丁之眼 (rift viewer)'), app.indexOf('// 奧丁之眼 mounts once'));
  return 'var nativeCombatEventId="0",nativeCombatEventIds=new Set(),eventLines=[],damageAccumulation=new Map(),lastEventAt=0;' +
    'var lastState={derived:{map:"prt_fild08",playerX:175,playerY:155,monsters:[{id:"7",mobId:1002,x:177,y:155,hp:500}]},character:{classId:0}};' +
    'var logTimes=[],hitTimes=[];function $(s){return document.querySelector(s)}function shouldRenderPlayerLog(){return true}' +
    'function eventNode(line){const r=document.createElement("div");r.textContent=line;return r}' +
    'function playInterfaceEventSound(){logTimes.push(performance.now())}function presentCombatEvent(){}' +
    renderers + '\n' + block + '\nensureOdinEye();window.testEye=odinEye;';
}
const results = {};
const browser = await chromium.launch({executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true});
for (const [label, rev] of [['before_9f6f0fc0', '9f6f0fc0'], ['after_server_time', null]]) {
  const page = await (await browser.newContext({viewport: {width: 1280, height: 900}})).newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.pathname === '/') return route.fulfill({contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><div id="hunt"><div class="combat-window" style="position:relative;width:360px;height:360px"></div></div><div id="log"></div><div id="damageFloatLayer"></div><span id="logLatency"></span>'});
    if (u.pathname.endsWith('.json')) return route.fulfill({contentType: 'application/json', body: '{}'});
    return route.fulfill({status: 404, body: ''});
  });
  await page.goto('http://odin.test/');
  for (const content of rift(rev)) await page.addScriptTag({content});
  await page.addScriptTag({content: bootstrap(rev)});
  await page.evaluate(() => {
    testEye.onEvent = e => { if (e.type === 'HIT') hitTimes.push(performance.now()); };
    testEye.open();
    window.T0 = Date.now();
    window.hit = (n, offset) => ({cursor: String(n), eventId: '123e4567-e89b-42d3-a456-426614174000:' + n,
      id: 'combat:123e4567-e89b-42d3-a456-426614174000:' + n, eventType: 'COMBAT_HIT', occurredAt: new Date(T0 + offset).toISOString(),
      at: new Date(T0 + offset).toISOString(), line: 'You attack Monster 波利 (7) (Dmg: 5)', facts: {entityId: 7, mobId: 1002, damage: 5, skillId: 0}});
    setTimeout(() => renderNativeCombatDelta([hit(1, 0), hit(2, 500), hit(3, 1000)]), 1200);
    setTimeout(() => renderNativeCombatDelta([hit(4, 1500), hit(5, 2000), hit(6, 2500)]), 2700);
  });
  await page.waitForTimeout(5200);
  const r = await page.evaluate(() => ({hits: hitTimes, logs: logTimes}));
  const gaps = a => a.slice(1).map((v, i) => Math.round(v - a[i]));
  results[label] = {hitCount: r.hits.length, hitGapsMs: gaps(r.hits), logCount: r.logs.length, logGapsMs: gaps(r.logs), errors};
  await page.context().close();
}
await browser.close();
console.log(JSON.stringify(results, null, 1));
