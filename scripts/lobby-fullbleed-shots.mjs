// G8L-211 M42 screenshots: usage `node scripts/lobby-fullbleed-shots.mjs <outDir> <head7> <base7>`.
// The status bar is drawn over the page by this script (translucent, like iOS black-translucent); the page itself has no band.
import path from 'node:path';
import {mkdirSync} from 'node:fs';
import {withFolderLobby} from './lib/lobby-folder-check.mjs';
import {INSETS} from './lib/lobby-fullbleed-check.mjs';

const [outDir, head, base] = process.argv.slice(2);
mkdirSync(outDir, {recursive: true});
const CAP = {timeout: 15000};
const CASES = [
  {name: 'portrait-normal', width: 393, height: 852, hidden: false, insets: INSETS},
  {name: 'portrait-hidden', width: 393, height: 852, hidden: true, insets: INSETS},
  {name: 'landscape-normal', width: 852, height: 393, hidden: false, insets: INSETS},
  {name: 'landscape-hidden', width: 852, height: 393, hidden: true, insets: INSETS},
  {name: 'portrait-hidden-no-safe-area', width: 393, height: 852, hidden: true, insets: {top: 0, bottom: 0, left: 0, right: 0}},
];
for (const c of CASES) {
  await withFolderLobby(async page => {
    await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', {insets: c.insets});
    await page.waitForFunction(top => {
      const p = document.createElement('div');
      p.style.cssText = 'position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top)';
      document.body.append(p);
      const px = parseFloat(getComputedStyle(p).paddingTop);
      p.remove();
      return px === top;
    }, c.insets.top, CAP);
    if (c.hidden) {
      await page.locator('.lobby-eye').click();
      await page.waitForFunction(() => document.body.classList.contains('lobby-eye-off'), null, CAP);
    }
    await page.evaluate(({insets, label}) => {
      const bar = document.createElement('div');
      bar.style.cssText = `position:fixed;left:0;right:0;top:0;height:${insets.top}px;z-index:2147483647;pointer-events:none;color:#fff;font:600 15px sans-serif;display:flex;justify-content:space-between;align-items:flex-end;padding:0 24px 8px;box-sizing:border-box;text-shadow:0 1px 3px #000`;
      bar.innerHTML = insets.top ? '<span>9:41</span><span>5G ▮▮▮ 100%</span>' : '';
      const home = document.createElement('div');
      home.style.cssText = `position:fixed;left:50%;bottom:8px;width:134px;height:5px;margin-left:-67px;border-radius:3px;background:#fff;z-index:2147483647;pointer-events:none;display:${insets.bottom ? 'block' : 'none'}`;
      const tag = document.createElement('div');
      tag.textContent = label;
      tag.style.cssText = 'position:fixed;right:4px;bottom:48px;z-index:2147483647;font:10px monospace;color:#fff;background:#000a;padding:1px 4px;pointer-events:none';
      document.body.append(bar, home, tag);
    }, {insets: c.insets, label: `head ${head} base ${base} ${c.name}`});
    await page.screenshot({path: path.join(outDir, `${c.name}.png`)});
    console.log('SHOT', c.name);
  }, {viewport: {width: c.width, height: c.height}});
}
