// G8L-211 R1c／R1d（使用者 12/06）：奧丁之眼記住層級＋可探索地圖鎖全開。
// 規則：
//   R1c 存值 0 關／1 半開／2 全開（舊值 '1' 即半開）；重開回到記住的層級，不播過場；不是玩家關的（closeKeepingIntent）保留存值。
//   R1d（使用者 12/06 改）頁面把 Native 的 explore.mapExplorable（眼關也有；舊 Native 沒有時看 allowed）交給 lockFull：
//       true＝不播破碎過場直接全開（關、半開都一樣）、按鈕鎖住、點了沒反應、記住層級寫 2；
//       false＝解鎖，照記住的層級（進城寫了 2＝仍全開；玩家在狩獵圖自己關／半開才變，重整記得）；串流關閉（fields＝null）不是換地圖，不解鎖。
// 真 Chromium＋真 odin-eye.js（含 index.html 的戰鬥窗與樣式），Playwright 手動時鐘（不 sleep）；不需要伺服器。
// 變異在記憶體內改送出的原始碼，不寫檔進產品目錄。
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import test, { after, before } from 'node:test';
import vm from 'node:vm';
import { chromium } from 'playwright';
import { playerPageSource } from './lib/player-page-source.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const read = file => readFileSync(join(DASH, file), 'utf8').replaceAll('\r\n', '\n');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json' };
const STORED = 'ghostIsland.odinEye.open'; // odin-eye.js STORAGE_KEY
const swap = (file, from, to) => { const source = read(file); assert.equal(source.split(from).length, 2, `mutation anchor (${file}): ${from}`); return { [`/${file}`]: source.replace(from, () => to) }; };
let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

function eyePage() {
  const index = read('index.html');
  const sheets = [...index.matchAll(/<link rel="stylesheet" href="\/([^"?]+\.css)[^"]*"/g)].map(m => m[1]);
  const combat = /<section class="window combat-window"[\s\S]*?id="log">/.exec(index)?.[0];
  const scripts = [...index.matchAll(/<script src="\/(odin-eye[^"?]*\.js)/g)].map(m => m[1]).filter(file => file !== 'odin-eye.js');
  assert.ok(combat && sheets.includes('odin-eye.css') && scripts.length, 'index.html anchors moved');
  // 頁面（app.js）的接點由測試扮演：地圖已出（sceneWait 假）。存值用頁面真的 localStorage（重整後還在）。
  return `<!doctype html><html><head><meta charset="utf-8">${sheets.map(file => `<link rel="stylesheet" href="/${file}">`).join('')}</head><body>
<main id="game" class="desktop"><section id="hunt" class="panel active" style="display:block">${combat}</div></section></section></main>
${[...scripts, 'odin-eye.js'].map(file => `<script src="/${file}"></script>`).join('')}
<script>
window.eye = window.roOdinEye.mount({ legacyScene: () => ({ active: () => false, loadPercent: () => -1 }), sceneWait: () => false });
</script></body></html>`;
}
// 一個情境＝一個新 context：先把重整前的存值種進 localStorage（只種一次，重整不重種），再開頁。
async function withEye(stored, sources, body) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    await context.route('http://localhost/**', route => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: eyePage() });
      if (Object.hasOwn(sources, path)) return route.fulfill({ contentType: TYPES[extname(path)], body: sources[path] });
      const file = join(DASH, path);
      if (path.startsWith('/api/') || !existsSync(file) || statSync(file).isDirectory()) return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
      return route.fulfill({ contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
    });
    await context.addInitScript(([key, value]) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(key, value); sessionStorage.setItem('seeded', '1'); } }, [STORED, stored]);
    const page = await context.newPage();
    await page.clock.install({ time: 0 }); await page.clock.pauseAt(1000); // 時間只由測試推進
    await page.goto('http://localhost/', { waitUntil: 'load' });
    await page.clock.runFor(100);
    await body({
      page,
      level: () => page.evaluate(() => window.eye.state().level),
      shown: () => page.evaluate(() => window.eye.state().shown),
      stored: () => page.evaluate(key => localStorage.getItem(key), STORED),
      button: () => page.evaluate(() => { const b = document.querySelector('#odinEyeToggle'); return { disabled: b.disabled, pressed: b.getAttribute('aria-pressed') }; }),
      full: () => page.evaluate(() => document.querySelector('#log').closest('.combat-window').classList.contains('odin-eye-full')),
      run: async ms => { await page.clock.fastForward(Math.max(0, ms - 100)); await page.clock.runFor(100); },
      click: async () => { await page.evaluate(() => document.querySelector('#odinEyeToggle').click()); await page.clock.runFor(50); },
      lock: async on => { await page.evaluate(v => window.eye.lockFull(v), on); await page.clock.runFor(50); },
      reload: async () => { await page.reload({ waitUntil: 'load' }); await page.clock.runFor(100); },
    });
  } finally { await context.close(); }
}

const SCENARIOS = {
  // R1c ①：全開後重整 5 次都直接回全開
  fullReload: sources => withEye('0', sources, async e => {
    assert.equal(await e.level(), 'closed');
    await e.click(); await e.run(6000); // 關→半開（過場跑完才收下一按）
    assert.equal(await e.level(), 'half'); assert.equal(await e.stored(), '1');
    await e.run(500); await e.click(); await e.run(8000); // 半開→全開
    assert.equal(await e.level(), 'full'); assert.equal(await e.stored(), '2', '全開存 2');
    for (let i = 1; i <= 5; i++) {
      await e.reload();
      assert.equal(await e.level(), 'full', `第 ${i} 次重整：一載入就是全開`);
      assert.equal(await e.full(), true, `第 ${i} 次重整：戰鬥窗是全開樣式`);
      assert.equal((await e.button()).disabled, false, `第 ${i} 次重整：沒有過場在跑（按鈕不鎖）`);
      assert.equal(await e.stored(), '2');
    }
  }),
  // 舊值 1＝半開；關眼存 0、再開存 1
  legacyHalf: sources => withEye('1', sources, async e => {
    assert.equal(await e.level(), 'half', '舊版存的 1：重開回半開');
    assert.equal(await e.full(), false);
    assert.equal((await e.button()).disabled, false, '半開直接到位（沒有過場）');
    await e.run(500); await e.click(); await e.run(8000); assert.equal(await e.stored(), '2');
    await e.run(500); await e.click(); await e.run(4000); // 全開→關
    assert.equal(await e.level(), 'closed'); assert.equal(await e.stored(), '0', '關眼存 0');
    await e.reload(); assert.equal(await e.level(), 'closed', '存 0：重開是關的');
    await e.run(500); await e.click(); await e.run(6000);
    assert.equal(await e.stored(), '1', '再開（半開）存 1');
  }),
  // 不是玩家關的（Native 關眼）：記住的全開留著
  keepIntent: sources => withEye('2', sources, async e => {
    assert.equal(await e.level(), 'full');
    await e.page.evaluate(() => window.eye.closeKeepingIntent()); await e.run(4000);
    assert.equal(await e.level(), 'closed');
    assert.equal(await e.stored(), '2', '不是玩家關的：存值留著');
    await e.reload(); assert.equal(await e.level(), 'full');
  }),
  // R1d：進城不管記住什麼都直接全開（不播破碎過場）、按鈕鎖住點了沒反應、記住層級寫 2；離城照記住的層級＝全開、按鈕可按
  ...Object.fromEntries(['0', '1', '2'].map(stored => [`lock${stored}`, sources => withEye(stored, sources, async e => {
    await e.page.evaluate(() => { // 已全開時進城：全開樣式一次都不拿掉（不收起重建）
      window.dropped = 0;
      new MutationObserver(list => { for (const m of list) if (!String(m.oldValue).includes('odin-eye-full')) window.dropped++; })
        .observe(document.querySelector('#log').closest('.combat-window'), { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
    });
    await e.lock(true);
    if (stored === '2') assert.equal(await e.page.evaluate(() => window.dropped), 0, '已全開進城：不收起重建');
    assert.equal(await e.level(), 'full', '鎖住：全開');
    assert.equal(await e.full(), true);
    const at = await e.shown(); await e.run(8000);
    assert.equal(await e.shown(), at, '一進城就是全開的終點（沒有破碎過場在跑）');
    assert.equal(await e.stored(), '2', '進城：記住層級寫全開');
    assert.equal((await e.button()).disabled, true, '鎖住：按鈕變暗（disabled）');
    await e.run(8000);
    assert.deepEqual(await e.button(), { disabled: true, pressed: 'true' }, '過場跑完仍鎖住');
    await e.click(); await e.run(4000); await e.page.evaluate(() => window.eye.cycle()); await e.run(4000);
    assert.equal(await e.level(), 'full', '點了沒反應');
    assert.equal(await e.stored(), '2', '點了沒反應：記住的全開不變');
    await e.lock(true); assert.equal(await e.level(), 'full', '同值再送不變');
    await e.lock(false); await e.run(4000);
    assert.equal(await e.level(), 'full', '離開可探索地圖：照記住的層級＝全開');
    assert.equal((await e.button()).disabled, false, '解鎖：按鈕可切');
    assert.equal(await e.stored(), '2');
  })])),
  // 使用者 12/06 驗收流程（縮小版）：眼關進城→全開；離城仍全開；狩獵圖關眼→重整、換狩獵圖仍關；開成半開→重整仍半開；再進城全開；離城照最後記住
  townFlow: sources => withEye('0', sources, async e => {
    assert.equal(await e.level(), 'closed');
    await e.lock(true);
    assert.equal(await e.level(), 'full', '眼關進城：直接全開');
    assert.equal((await e.button()).disabled, true, '城鎮：按鈕停用');
    await e.lock(false); await e.run(500);
    assert.equal(await e.level(), 'full', '去掛機：仍全開');
    assert.equal((await e.button()).disabled, false, '狩獵圖：按鈕可按');
    await e.click(); await e.run(4000); // 全開→關
    assert.equal(await e.level(), 'closed'); assert.equal(await e.stored(), '0', '狩獵圖關眼：記住關');
    await e.reload(); assert.equal(await e.level(), 'closed', '重整仍關');
    await e.lock(false); assert.equal(await e.level(), 'closed', '換狩獵圖（仍不可探索）仍關');
    await e.run(500); await e.click(); await e.run(6000); // 關→半開
    assert.equal(await e.level(), 'half'); assert.equal(await e.stored(), '1');
    await e.reload(); assert.equal(await e.level(), 'half', '重整仍半開');
    await e.lock(true); assert.equal(await e.level(), 'full', '再進城：全開');
    await e.lock(false); await e.run(500);
    assert.equal(await e.level(), 'full', '回狩獵圖：照最後記住的層級（進城寫的全開）');
  }),
  // 半開時進城：不走 full() 的碎裂過場，一進城就在全開終點
  townFromHalf: sources => withEye('1', sources, async e => {
    assert.equal(await e.level(), 'half');
    await e.lock(true);
    assert.equal(await e.level(), 'full');
    const at = await e.shown(); await e.run(8000);
    assert.equal(await e.shown(), at, '半開進城：沒有半開→全開的碎裂過場');
  }),
  // 城裡被 Native 收起（closeKeepingIntent，不是玩家關的）：離城照記住的全開再打開
  townNativeClosed: sources => withEye('0', sources, async e => {
    await e.lock(true);
    await e.page.evaluate(() => window.eye.closeKeepingIntent()); await e.run(4000);
    assert.equal(await e.level(), 'closed'); assert.equal(await e.stored(), '2');
    await e.lock(false); await e.run(500);
    assert.equal(await e.level(), 'full', '離城：照記住的全開');
  }),
  // 另一個分頁在狩獵圖把眼關了（localStorage 共用，存 0）：這頁離城照記住的關
  townOtherTab: sources => withEye('0', sources, async e => {
    await e.lock(true);
    await e.page.evaluate(key => localStorage.setItem(key, '0'), STORED);
    await e.lock(false); await e.run(4000);
    assert.equal(await e.level(), 'closed', '離城：照記住的關');
  }),
  // R1d：城鎮重整 3 次（記住半開、Native 回 mapExplorable）都全開且按鈕點了無反應
  townReload: sources => withEye('1', sources, async e => {
    for (let i = 1; i <= 3; i++) {
      if (i > 1) await e.reload();
      await e.lock(true); await e.run(8000);
      assert.equal(await e.level(), 'full', `第 ${i} 次：全開`);
      await e.click(); await e.run(4000);
      assert.equal(await e.level(), 'full', `第 ${i} 次：按鈕點了無反應`);
      assert.equal(await e.stored(), '2', `第 ${i} 次：進城記住層級寫全開`);
    }
  }),
};
for (const [name, run] of Object.entries(SCENARIOS)) void test(`odin-eye 層級 ${name}`, { timeout: 120000 }, () => run({}));

// ── 頁面接線（app.js odinExploreState，真函式片段在 vm）──────────────────────
function explorePage(appSource = playerPageSource().replaceAll('\r\n', '\n')) {
  const at = appSource.indexOf('function odinExploreState('), to = appSource.indexOf('function odinSightIntent(', at);
  assert.ok(at >= 0 && to > at, 'app.js odinExploreState anchors');
  const calls = [];
  const c = vm.createContext({ odinExploreField: null, odinRblStage: null, odinExplore: { update() {} }, odinDamageView: { lockFull: on => calls.push(on) } });
  vm.runInContext(appSource.slice(at, to), c);
  return { calls, state: fields => c.odinExploreState(fields) };
}
const wiring = appSource => {
  const p = explorePage(appSource);
  p.state({ explore: { allowed: false, mapExplorable: true, near: [] } }); // 眼關進城（使用者 12/06）
  p.state({ explore: { allowed: true, mapExplorable: true, near: [] } });
  p.state({ explore: { allowed: true, near: [] } }); // 舊 Native（沒有 mapExplorable）
  p.state({ phase: 'IDLE' }); // 沒帶 explore：不變
  p.state({ explore: null }); // Native 修剪：不變
  p.state(null); // 串流關閉：不是換地圖
  p.state({ explore: { allowed: false, mapExplorable: false } });
  p.state({ explore: { allowed: 'yes', mapExplorable: 'yes' } }); // 只認 true
  assert.deepEqual(p.calls, [true, true, true, false, false], '只有 Native 的 explore.mapExplorable／allowed 決定鎖；串流關閉不解鎖');
};
void test('頁面接線：explore.mapExplorable 交給 lockFull；沒帶／修剪／串流關閉不動', () => wiring(playerPageSource().replaceAll('\r\n', '\n')));

const red = name => error => { console.log(`mutant ${name} red: ${String(error.message).split('\n')[0].slice(0, 160)}`); return error instanceof assert.AssertionError; };
const eyeMutant = (from, to) => swap('odin-eye.js', from, to);
// 每個新判斷／比較／敘述各一個；指定會紅的情境。
const MUTANTS = {
  readFullAsHalf: [() => eyeMutant(`return v === '2' ? 2 : v === '1' ? 1 : 0;`, `return v === '2' ? 1 : v === '1' ? 1 : 0;`), 'fullReload'],
  legacyOneIgnored: [() => eyeMutant(`return v === '2' ? 2 : v === '1' ? 1 : 0;`, `return v === '2' ? 2 : 0;`), 'legacyHalf'],
  lockFromHalfShatters: [() => eyeMutant(`if (st.opened && !st.full) finishClose();`, ''), 'townFromHalf'],
  lockRebuildsFull: [() => eyeMutant(`if (st.opened && !st.full) finishClose();`, `if (st.opened) finishClose();`), 'lock2'],
  buttonNotLocked: [() => eyeMutant(`lock = locked || busy();`, `lock = busy();`), 'lock2'],
  restoredWithoutFullLook: [() => eyeMutant(`      if (st.full) { win.classList.add('odin-eye-full'); showBattle(); }`, ''), 'fullReload'],
  fullNotStored: [() => eyeMutant(`st.full = true; remember(2);`, `st.full = true;`), 'fullReload'],
  openAlwaysHalf: [() => eyeMutant(`remember(st.full ? 2 : 1); safe(() => options.onIntent?.(true));`, `remember(1); safe(() => options.onIntent?.(true));`), 'fullReload'],
  closeNotStored: [() => eyeMutant(`remember(0); safe(() => options.onIntent?.(false));`, `safe(() => options.onIntent?.(false));`), 'legacyHalf'],
  restoreNeverFull: [() => eyeMutant(`st.full = level === 2;`, `st.full = false;`), 'fullReload'],
  lockDoesNothing: [() => eyeMutant(`        restore(2);\n      } else {`, `      } else {`), 'lock0'],
  unlockKeepsOpen: [() => eyeMutant(`if (level === 0) { if (shown) close(); }`, `if (level === 0) {}`), 'townOtherTab'],
  unlockKeepsFull: [() => eyeMutant(`else if (level !== shown) { if (st.opened) finishClose(); restore(level); }`, ''), 'townNativeClosed'],
  clickWhileLocked: [() => eyeMutant(`if (locked) return; const t = now()`, `const t = now()`), 'lock1'],
  mountAlwaysHalf: [() => eyeMutant(`restore(readStored(storage)); // 上次開著`, `open(false); // 上次開著`), 'fullReload'],
  keepIntentHalf: [() => eyeMutant(`closeKeepingIntent: () => { const kept = readStored(storage); close(); remember(kept); }`, `closeKeepingIntent: () => { close(); remember(1); }`), 'keepIntent'],
};
void test('變異（odin-eye.js）必須紅', { timeout: 900000 }, async () => {
  for (const [name, [sources, scenario]] of Object.entries(MUTANTS)) await assert.rejects(() => SCENARIOS[scenario](sources()), red(name));
});
void test('變異（app.js 接線）必須紅', () => {
  const app = playerPageSource().replaceAll('\r\n', '\n'), WIRE = '  if (fields !== null) odinDamageView?.lockFull?.(odinExploreField?.mapExplorable === true || odinExploreField?.allowed === true);';
  assert.equal(app.split(WIRE).length, 2, 'mutation anchor (app.js wiring)');
  for (const [name, to] of Object.entries({
    notWired: '',
    unlocksOnStreamClose: '  odinDamageView?.lockFull?.(odinExploreField?.mapExplorable === true || odinExploreField?.allowed === true);',
    truthy: '  if (fields !== null) odinDamageView?.lockFull?.(Boolean(odinExploreField?.mapExplorable) || Boolean(odinExploreField?.allowed));',
    allowedOnly: '  if (fields !== null) odinDamageView?.lockFull?.(odinExploreField?.allowed === true);',
    explorableOnly: '  if (fields !== null) odinDamageView?.lockFull?.(odinExploreField?.mapExplorable === true);',
  })) assert.throws(() => wiring(app.replace(WIRE, () => to)), red(name));
});
