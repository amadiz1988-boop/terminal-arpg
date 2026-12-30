// G8L-211 過場畫在手札的紙上：真瀏覽器量字幕看不看得到（12/30 iPhone：畫面往下掉、把字蓋住，只聽到旁白）。
// WebKit 才重現得出來（它拿整個螢幕當畫面高度的 100%）；這台有裝就一起跑，沒裝只跑 Chromium。假故事、占位圖。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { chromium, webkit } from 'playwright';
import { openJournal } from './lib/story-journal-page.mjs';

const VIEWS = [[393, 805], [393, 700], [390, 797], [440, 956], [320, 568], [852, 393], [568, 320]], LINE = '一二三四五六七八九十'.repeat(3), CLIP = `/ro/audio/npc-fixed/${'a'.repeat(64)}.ogg`;
const POSTER = '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1080"><rect width="720" height="1080" fill="#7a5"/></svg>'; // 和過場影片一樣 2:3
const look = page => page.evaluate(() => {
  const box = e => { const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; }, words = document.querySelector('.story-show-words'), p = words.querySelector('p'), t = box(p), back = document.querySelector('.story-show-back');
  return { words: box(words), text: t, lines: Math.round(t.height / parseFloat(getComputedStyle(p).lineHeight)), size: parseFloat(getComputedStyle(p).fontSize), pic: box(document.querySelector('.story-show-img:not([hidden])')), back: box(back), hit: back.contains(document.elementFromPoint(box(back).left + 30, box(back).top + 22)), ink: getComputedStyle(p).color, key: !!words.querySelector('.sound-off') };
});
const light = (page, x, y) => page.screenshot({ clip: { x, y, width: 4, height: 4 } }).then(png => page.evaluate(async b64 => { const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode(); const g = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d'); g.drawImage(img, 0, 0, 1, 1); const [r, gr, b] = g.getImageData(0, 0, 1, 1).data; return (r + gr + b) / 3; }, png.toString('base64')));

for (const [name, engine] of Object.entries({ chromium, webkit })) test(`${name}：各種螢幕都看得到三行字、不被畫面蓋住、底是紙`, { timeout: 180000, skip: !existsSync(engine.executablePath()) && '這台沒裝' }, async () => {
  const browser = await engine.launch();
  try {
    for (const [width, height] of VIEWS) for (const silent of [false, true]) {
      const film = { poster: '/art/tall.svg', video: '/art/none.mp4', seconds: 60, lines: [{ at: 0, text: LINE, ...(silent && { audioUrl: CLIP }) }] }, j = await openJournal(browser, { view: { width, height }, film, still: true }), { page } = j, where = `${width}x${height}${silent ? '（聲音關掉）' : ''}`;
      try {
        await page.route('**/art/tall.svg', r => r.fulfill({ contentType: 'image/svg+xml', body: POSTER })); if (silent) await page.evaluate(async () => { const { setAudioPrefs } = await import('/audio-prefs.mjs'); setAudioPrefs({ soundEnabled: false }); });
        await page.evaluate(() => document.querySelector('.story-play').click()); await page.waitForFunction(() => { const i = document.querySelector('img.story-show-img'); return i && !i.hidden && i.naturalWidth > 0 && document.querySelector('.story-show-words p span'); }); await page.waitForTimeout(400); const s = await look(page);
        assert.ok(s.lines >= 2 && s.size >= 19, `${where} ${JSON.stringify(s)}`); assert.equal(s.key, silent, where);
        assert.ok(s.text.top >= s.words.top - 1 && s.text.bottom <= Math.min(s.words.bottom, height) + 1 && s.text.left >= 0 && s.text.right <= width && s.words.height >= 96, `${where}：字整段在看得到的地方 ${JSON.stringify(s)}`);
        assert.ok(s.pic.bottom <= s.text.top + 1 || s.pic.right <= s.text.left + 1, `${where}：畫面沒有蓋到字 ${JSON.stringify(s)}`); assert.ok(s.pic.bottom <= height && s.pic.width > 120, `${where}：畫面整張都在`);
        assert.ok(s.hit && s.back.width >= 44 && s.back.height >= 44, `${where}：跳過按得到`); assert.ok(await light(page, s.text.left + 2, s.words.bottom - 6) > 140, `${where}：底是紙不是黑`); assert.ok(s.ink.match(/\d+/g).slice(0, 3).every(n => n < 90), `${where}：墨色字`); assert.deepEqual(j.errors, []);
      } finally { await j.close(); }
    }
  } finally { await browser.close(); }
});
