// G8L-211 R5（中控 12/05 裁定 1b＋B；使用者 12/05 21:55「動畫的時候再按一下，它又關起來了」）：
// 手機 390×844 真觸控（Playwright touchscreen.tap：真 touch／pointer 事件，disabled 按鈕照瀏覽器規則吞 click）連按奧丁之眼。
// 重用 odin-shatter-browser.mjs 的 shatterPage（真 Canvas2D、手動時鐘、無計時器）；用法：node odin-eye-tap-browser.mjs [chromium|webkit] [timeline.json] [替代 odin-eye.js]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { shatterPage } from './odin-shatter-browser.mjs';

export async function tapTimeline(engine, code) {
  const browser = await engine.launch({ headless: true });
  try {
    const touch = { newPage: async (o) => {
      // WebKit（Windows 版 Playwright）加 isMobile 時觸控點不到按鈕（沒鎖的按鈕也收不到 click，事件落到父層）：只開觸控
      const context = await browser.newContext({ ...o, hasTouch: true, isMobile: engine.name() === 'chromium' });
      await context.addInitScript(() => { window.requestIdleCallback ??= () => 0; }); // WebKit 沒有 requestIdleCallback：產品會退回 setTimeout 預熱，shatterPage 禁計時器；這裡只略過預熱
      return context.newPage();
    } };
    const page = await shatterPage(touch, { width: 390, height: 844, ...(code ? { code } : {}) });
    await page.evaluate(() => { // 重掛一次，只多接 onIntent 計數（odin_eye on/off 指令就是從這裡送）
      window.eye.destroy(); window.intents = [];
      window.eye = window.roOdinEye.mount({ ...window.fixture.options, onIntent: on => window.intents.push(on) });
    });
    const box = await page.locator('#odinEyeToggle').boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    let clock = 0;
    const look = () => page.evaluate(() => { const s = window.eye.state(); return { disabled: document.getElementById('odinEyeToggle').disabled, level: s.level, phase: s.phase, debris: window.fixture.transforms.length, intents: window.intents.join() }; });
    const tap = async (label) => { const before = await look(); await page.touchscreen.tap(x, y); const after = await look(); taps.push({ t: clock, label, disabledAtTap: before.disabled, level: after.level, phase: after.phase, intents: after.intents }); return after; };
    const frames = async (n) => { // 頁內一次推 n 格（每格 16 ms），回傳每格的鎖與碎片數
      const rows = await page.evaluate((n) => Array.from({ length: n }, () => { window.fixture.step(16); return [document.getElementById('odinEyeToggle').disabled, window.fixture.transforms.length]; }), n);
      for (const [disabled, debris] of rows) { clock += 16; if (seg && debris > 0) seg.lastDebris = clock - seg.at; if (seg && seg.release === null && !disabled) seg.release = clock - seg.at; }
    };
    const settle = async () => { while (seg.release === null && clock - seg.at < 6000) await frames(16); await frames(31); }; // 推到解鎖，再停手約 0.5 s
    const taps = [], segments = [];
    let seg = null;
    const segment = (name) => { seg = { name, at: clock, release: null, lastDebris: 0 }; segments.push(seg); };

    segment('連點：關→半開');
    await tap('連點 1');
    for (let i = 2; i <= 31; i++) { await frames(5); await tap('連點 ' + i); } // 開眼那下之後每 80 ms 再點 30 下（共 2.4 s）
    let s = await look();
    assert.equal(seg.release !== null && seg.release <= clock - seg.at, true, '連點跨過半開解鎖點');
    assert.deepEqual({ level: s.level, phase: s.phase, intents: s.intents }, { level: 'half', phase: 'open', intents: 'true' }, '連點停在半開、只送 1 個 on');
    await frames(31); // 停手約 0.5 s
    segment('停 0.5 s 再點：半開→全開');
    s = await tap('停 0.5 s 後');
    assert.deepEqual({ level: s.level, intents: s.intents }, { level: 'full', intents: 'true' }, '停手 0.4 s 以上再點進全開');
    await settle();
    segment('正常間隔：全開→關');
    s = await tap('正常 1');
    assert.equal(s.phase, 'closing');
    await settle();
    segment('正常間隔：關→半開（只驗換段）');
    s = await tap('正常 2');
    assert.deepEqual({ level: s.level, intents: s.intents }, { level: 'half', intents: 'true,false,true' });
    return { engine: engine.name(), viewport: '390x844 touch', taps, segments };
  } finally { await browser.close(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = await tapTimeline(process.argv[2] === 'webkit' ? webkit : chromium, process.argv[4] && fs.readFileSync(process.argv[4], 'utf8'));
  if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(out, null, 1));
  console.log('PASS tap ' + out.engine + ' ' + JSON.stringify(out.segments));
}
