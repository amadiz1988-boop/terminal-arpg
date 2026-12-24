// Static Dashboard component proof. No Dashboard startup, accounts, DB or gameplay API.
// node scripts/test-costume-equipment-browser.mjs --evidence <directory>
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { resolveEquipmentAsset } from '../ops/ro-stack/ro-asset-resolver.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const root = resolve(import.meta.dirname, '..');
const web = join(root, 'ops/ro-stack/dashboard');
const evidenceArg = process.argv.indexOf('--evidence');
const evidence = evidenceArg < 0 ? null : resolve(process.argv[evidenceArg + 1]);
const assetRoot = process.env.G171_FIXTURE_ASSET_ROOT;
const iconRoot = process.env.GACHA_PRIVATE_ASSET_ROOT;
const read = (file) => readFileSync(join(web, file), 'utf8').replaceAll('\r\n', '\n');
const html = read('index.html');
const app = playerPageSource().replaceAll('\r\n', '\n');
const fn = (name) => {
  const match = app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'));
  assert.ok(match, name);
  return match[0];
};
const gearPages = app.match(/^document\.querySelector\('\.gear-plate'\)\?\.addEventListener\([^]*?^\}\);/m)[0]; // the page's own 裝備｜服飾 switch
const slotBits = app.match(/^const equipmentSlotBits = \[[^]*?^\];/m)[0];
const slotLabels = app.match(/^const equipmentSlotLabels = Object.freeze\({[^]*?^}\);/m)[0];
const equipment = html.match(/<section id="equipment"[^]*?<\/section>(?=\s*<section id="inventory")/)[0]
  .replace('class="panel"', 'class="panel active"');
const preview = html.slice(html.indexOf('      <div\n        id="cardArtPreview"'),
  html.indexOf('      <div\n        id="cardArtPreview"') + html.slice(html.indexOf('      <div\n        id="cardArtPreview"')).indexOf('</section>\n      </div>') + '</section>\n      </div>'.length);
assert.ok(preview.includes('cardArtPreviewAction'));
const ids = [5909, 15840, 5914, 20516];
const resolved = Object.fromEntries(ids.map((id) => [id, resolveEquipmentAsset(id)]));
const items = ids.map((itemId, i) => ({ itemId, name: resolved[itemId].name, category: 'equipment',
  slot: resolved[itemId].equipSlot, equipMask: [1024, 2048, 4096, 8192][i],
  inventoryIndex: i + 1, inventoryGeneration: 17, equipped: true, refine: 0, amount: 1 }));
const fixture = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>G8L-171 本機 Fixture</title>
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/ro-ui-kit.css">
<link rel="stylesheet" href="/game-glass.css"><link rel="stylesheet" href="/liquid-glass.css"><link rel="stylesheet" href="/gear-page.css"></head><body>
<main id="game" class="desktop"><header class="brand">本機 Fixture · 服飾裝備</header>${equipment}${preview}</main>
<script src="/ro-ui-kit.js"></script><script>
const $ = (s) => document.querySelector(s);
let cardArtPreviewHideTimer, cardArtPreviewAnchor, cardArtPreviewReturnFocus, inventoryItemClickTimer, inventoryLoading = false;
const roAssetDebug = false, lastState = null, jobNames = { 0: '初心者' }, characterShowcase = {};
const inventoryItems = ${JSON.stringify(items)};
const assets = ${JSON.stringify(resolved)};
window.roAssetResolver = { resolveEquipmentAsset: (item) => assets[item.itemId] };
const preloadCharacterShowcase = async () => {};
const openCardMergeDialog = () => { throw new Error('Unexpected card operation'); };
window.fixtureActions = []; window.fixtureLongTasks = []; window.fixtureEvents = [];
for (const type of ['click','dblclick']) document.addEventListener(type, event =>
  fixtureEvents.push({type, target:event.target.id || event.target.closest('[data-slot]')?.dataset.slot || event.target.outerHTML.slice(0,160)}), true);
new PerformanceObserver(list => fixtureLongTasks.push(...list.getEntries().map(e => e.duration)))
  .observe({type:'longtask', buffered:true});
${slotBits}\n${slotLabels}
${['equipmentTooltip', 'descriptionArtOf', 'attachItemDetailData', 'inventoryIdentityOf', 'hasInventoryIdentity',
  'nodeInventoryIdentity', 'cardArtTouchMode', 'cardArtPreviewSourceNode', 'positionCardArtPreview',
  'openCardArtPreview', 'closeCardArtPreview', 'scheduleCardArtPreviewClose', 'setupCardArtPreview', 'setEquipment'].map(fn).join('\n')}
setEquipment({classId:0, name:'服飾展示角色（Fixture）', sex:'F', hair:1, hairColor:0}, inventoryItems, {});
$('#equipmentInventoryList').replaceChildren();
const bagItem = document.createElement('div'); bagItem.className = 'inventory-item';
bagItem.innerHTML = '<b></b>'; bagItem.querySelector('b').textContent = assets[20516].name;
bagItem.dataset.action = 'equip'; bagItem.dataset.inventoryIndex = '9'; bagItem.dataset.inventoryGeneration = '17';
attachItemDetailData(bagItem, {...inventoryItems[3], inventoryIndex:9, equipped:false}, assets[20516]);
$('#equipmentInventoryList').append(bagItem);
// Only the outgoing UI intent is observed here. No simulated Native success.
document.addEventListener('dblclick', event => {
  const node = event.target.closest('.inventory-item, .equip-slot.equipped');
  if (node) fixtureActions.push({action:node.dataset.action, ...nodeInventoryIdentity(node)});
});
setupCardArtPreview();
${gearPages}
</script></body></html>`;

const mime = { '.css':'text/css', '.js':'text/javascript', '.png':'image/png', '.webp':'image/webp' };
const server = createServer((req, res) => {
  const pathname = new URL(req.url, 'http://fixture').pathname;
  if (pathname === '/') return res.writeHead(200, {'content-type':'text/html; charset=utf-8'}).end(fixture);
  let base = web, relative = pathname.slice(1);
  if (/^\/api\/gacha\/assets\/gods\/item-icons\/\d+\.png$/.test(pathname)) {
    base = iconRoot; relative = pathname.slice('/api/gacha/assets/'.length);
  } else if (pathname.startsWith('/api/')) return res.writeHead(403).end();
  else if (pathname.startsWith('/ro/')) base = assetRoot ?? join(root, 'public');
  if (!base) return res.writeHead(404).end();
  const target = resolve(base, relative);
  if (!target.startsWith(resolve(base) + sep)) return res.writeHead(403).end();
  try {
    const body = readFileSync(target);
    res.writeHead(200, {'content-type':mime[extname(target)] ?? 'application/octet-stream'}).end(body);
  }
  catch { res.writeHead(404).end(); }
});
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const waitFor = async (probe) => {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const value = await probe().catch(() => null);
    if (value) return value;
    await sleep(80);
  }
  throw new Error('Fixture timed out');
};
let chrome, socket, profile, send;
const results = { result:'FAIL', scope:'STATIC_FIXTURE_ONLY', productionWritten:false, dbWrites:false, viewports:{} };
try {
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  profile = mkdtempSync(join(tmpdir(), 'g171-chrome-'));
  chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], {windowsHide:true, stdio:'ignore'});
  const debugPort = await waitFor(async () => existsSync(join(profile, 'DevToolsActivePort')) &&
    Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]));
  const pages = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
  socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
  await new Promise((done) => socket.addEventListener('open', done, {once:true}));
  let seq = 0;
  const pending = new Map();
  socket.addEventListener('message', ({data}) => {
    const msg = JSON.parse(data);
    if (pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  });
  send = (method, params = {}) => new Promise((done, fail) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); fail(new Error(`CDP timeout: ${method}`)); }, 15_000);
    pending.set(id, msg => { clearTimeout(timer); if (msg.error) fail(new Error(JSON.stringify(msg.error))); else done(msg.result); });
    socket.send(JSON.stringify({id, method, params}));
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true});
    assert.ok(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const click = async (selector, touch, opensPopup = true) => {
    const point = await evaluate(`(() => { const n=document.querySelector(${JSON.stringify(selector)}); n.scrollIntoView({block:'center'}); const r=n.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    if (touch) {
      await send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[point]});
      await send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
    } else {
      await send('Input.dispatchMouseEvent', {type:'mouseMoved', ...point});
      await send('Input.dispatchMouseEvent', {type:'mousePressed', ...point, button:'left', clickCount:1});
      await send('Input.dispatchMouseEvent', {type:'mouseReleased', ...point, button:'left', clickCount:1});
    }
    if (opensPopup) {
      await waitFor(() => evaluate(`document.querySelector('#cardArtPreview').classList.contains('mobile') && !document.querySelector('#cardArtPreview').classList.contains('hidden')`));
      await sleep(150); // Exceed the 90ms hover-close timer after a clicked modal opens.
      assert.equal(await evaluate("document.querySelector('#cardArtPreview').classList.contains('hidden')"),false,'clicked detail must remain open');
    }
  };
  const shot = async (name, fullPage = false) => {
    if (!evidence) return;
    await evaluate('new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))');
    const clip = fullPage ? await evaluate('({x:0,y:0,width:innerWidth,height:document.documentElement.scrollHeight,scale:1})') : undefined;
    const {data} = await send('Page.captureScreenshot', {format:'png', captureBeyondViewport:fullPage, ...(clip ? {clip} : {})});
    writeFileSync(join(evidence, name + '.png'), Buffer.from(data, 'base64'));
  };
  if (evidence) mkdirSync(evidence, {recursive:true});
  await send('Page.enable');
  for (const [label, width, height, mobile] of [['desktop-1280',1280,900,false], ['phone-390-dpr3',390,844,true]]) {
    await send('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:mobile ? 3 : 1,mobile});
    await send('Emulation.setTouchEmulationEnabled', {enabled:mobile});
    await send('Page.navigate', {url:origin});
    await waitFor(() => evaluate("document.readyState === 'complete' && document.querySelectorAll('#costumeEquipment .equipped img').length === 4"));
    await waitFor(() => evaluate("[...document.querySelectorAll('#costumeEquipment img')].every(i=>i.complete && i.naturalWidth>0)"));
    // The worn costumes are the 服飾 page of the plate; the 裝備 page shows none of them, and the button swaps the two.
    const shown = () => evaluate("[...document.querySelectorAll('#equipment .equip-slot')].filter(n => n.getClientRects().length).map(n => n.dataset.slot.startsWith('costume'))");
    assert.deepEqual(await shown(), Array(10).fill(false), '裝備 page: the ten places, no costume');
    await click('[data-gear-tab="costume"]', mobile, false);
    assert.deepEqual(await shown(), Array(4).fill(true), '服飾 page: the four costume places');
    const layout = await evaluate(`(() => {
      const slots=[...document.querySelectorAll('#costumeEquipment .equip-slot')];
      return {width:innerWidth,dpr:devicePixelRatio,scrollWidth:document.documentElement.scrollWidth,
        slots:slots.map(n=>{const r=n.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,height:r.height,overflow:n.scrollWidth>n.clientWidth};}),
        navigationMs:performance.getEntriesByType('navigation')[0].duration}; })()`);
    assert.equal(layout.width,width);
    assert.ok(layout.scrollWidth <= width, 'page overflows');
    for (const slot of layout.slots) assert.ok(slot.left >= 0 && slot.right <= width && slot.height >= 44 && !slot.overflow, JSON.stringify(slot));
    await evaluate('scrollTo(0,0)');
    await shot(`equipment-${label}`,true);
    const started = Date.now();
    for (const slot of ['costumeHeadTop','costumeHeadMid','costumeHeadLow','costumeGarment']) {
      await click(`[data-slot="${slot}"]`,mobile);
      assert.equal(await evaluate("document.querySelector('#cardArtPreviewAction').textContent"),'卸下');
      if (slot === 'costumeGarment') {
        await waitFor(() => evaluate("document.querySelector('#cardArtPreviewImage').naturalWidth > 0"));
        const popup = await evaluate(`(() => { const n=document.querySelector('#cardArtPreviewPanel'), r=n.getBoundingClientRect(); return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,name:document.querySelector('#itemDetailName').textContent,description:document.querySelector('#cardArtPreviewDescription').textContent,image:document.querySelector('#cardArtPreviewImage').getAttribute('src'),buttonHeight:document.querySelector('#cardArtPreviewAction').getBoundingClientRect().height}; })()`);
        assert.equal(popup.name,resolved[20516].name); assert.ok(popup.description);
        assert.ok(popup.image.includes('/20516.png')); assert.ok(popup.buttonHeight >= 44);
        assert.ok(popup.left >= 0 && popup.right <= width && popup.top >= 0 && popup.bottom <= height);
        layout.popup = popup;
        await shot(`item-20516-${label}`);
      }
      if (slot !== 'costumeGarment') await evaluate('closeCardArtPreview()');
    }
    results.viewports[label] = layout;
    assert.equal(await evaluate('fixtureActions.length'),0);
    await click('#cardArtPreviewAction',mobile,false);
    await click('.inventory-item[data-card-art-item-id="20516"]',mobile);
    assert.equal(await evaluate("document.querySelector('#cardArtPreviewAction').textContent"),'穿上');
    await click('#cardArtPreviewAction',mobile,false);
    const actions = await evaluate('fixtureActions');
    layout.events = await evaluate('fixtureEvents');
    assert.deepEqual(actions.map(a=>a.action),['unequip','equip']);
    assert.deepEqual(actions.map(a=>a.inventoryIndex),[4,9]);
    results.viewports[label] = {...layout, actions, interactionBatchMs:Date.now()-started,
      longTasksMs:await evaluate('fixtureLongTasks')};
  }
  results.result = 'PASS';
  console.log('PASS costume layout, 4 detail popups, 20516 image, equip/unequip UI intents: desktop + phone DPR3');
} finally {
  if (send) await send('Browser.close').catch(() => {});
  socket?.close();
  const browserExited = () => !chrome || chrome.exitCode !== null || chrome.signalCode !== null;
  if (!browserExited()) await Promise.race([once(chrome,'exit'), sleep(2000)]);
  if (!browserExited()) { chrome.kill(); await once(chrome,'exit'); }
  server.closeAllConnections();
  await new Promise(done => server.close(done));
  if (profile) { assert.ok(resolve(profile).startsWith(resolve(tmpdir()) + sep + 'g171-chrome-')); try { rmSync(profile,{recursive:true,force:true,maxRetries:20,retryDelay:250}); } catch (error) { console.error('profile not removed', error.code); } }
  results.cleanup = {browserPid:chrome?.pid, browserStopped:browserExited(), browserExitCode:chrome?.exitCode,
    browserSignalCode:chrome?.signalCode, serverStopped:!server.listening, profileRemoved:!profile || !existsSync(profile)};
  if (evidence) writeFileSync(join(evidence,'browser-result.json'),JSON.stringify(results,null,2)+'\n');
}
