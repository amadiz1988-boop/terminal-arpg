#!/usr/bin/env node
// 手札的截圖（假故事、占位圖）：node scripts/shoot-story-journal.mjs <放圖的資料夾>
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { ART, SIDE, UP, openJournal } from './lib/story-journal-page.mjs';

const out = process.argv[2] ?? 'story-journal-shots'; mkdirSync(out, { recursive: true }); const browser = await chromium.launch();
async function shot(name, options, act = async () => {}) { const j = await openJournal(browser, { scale: 2, ...options }); await act(j.page); await j.page.waitForTimeout(500); await j.page.screenshot({ path: join(out, `${name}.png`) }); if (j.errors.length) throw new Error(j.errors.join()); await j.close(); console.log(join(out, `${name}.png`)); }
const play = async page => { await page.click('.story-play'); await page.waitForSelector('.story-show-words p'); await page.waitForTimeout(1200); };
try {
  await shot('1-主線', { view: UP }); await shot('2-支線', { view: UP, args: { kind: 'side' } }); await shot('3-重看過場', { view: UP }, play);
  await shot('4-主線第二頁', { view: UP }, page => page.click('.story-corner-next')); await shot('5-橫式', { view: SIDE }); await shot('5b-橫式第二攤', { view: SIDE }, page => page.click('.story-corner-next')); await shot('6-橫式重看', { view: SIDE }, play);
  await shot('8-接上底圖的位置', { view: UP, art: ART, still: true }); await shot('9-橫式接上底圖的位置', { view: SIDE, art: ART, still: true }); await shot('10-想通了', { view: UP, args: { kind: 'side' } }, async page => { await page.click('.story-book-think'); await page.click('.story-clue[data-id="C801"]'); await page.click('.story-clue[data-id="C802"]'); await page.click('.story-book-go'); await page.waitForSelector('.story-found'); });
  await shot('7-放在一起想', { view: UP }, async page => { await page.click('.story-corner-next'); await page.waitForTimeout(600); await page.click('.story-book-think'); await page.click('.story-clue[data-id="C002"]'); });
} finally { await browser.close(); }
