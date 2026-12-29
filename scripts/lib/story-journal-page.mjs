// 手札的測試頁：真的 odin-story-book.mjs 和樣式，伺服器是假的；故事只用 scripts/fixtures/npc-story，圖是這裡畫的占位圖。
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const ROOT = join(import.meta.dirname, '../..'), DASH = join(ROOT, 'ops/ro-stack/dashboard'), TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css' };
export const UP = Object.freeze({ width: 390, height: 844 }), SIDE = Object.freeze({ width: 844, height: 390 });
const json = f => JSON.parse(readFileSync(join(ROOT, 'scripts/fixtures/npc-story', f), 'utf8')), T = json('clues.json'), CH = json('chapters.json').chapters, TOWN = json('towns/testmap.json');

// 占位圖：色塊加線條
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const kitchen = (sky, spoon) => svg(960, 540, `<rect width="960" height="540" fill="${sky}"/><rect y="350" width="960" height="190" fill="#8a5f3c"/><g stroke="#6f4a2c" stroke-width="5"><path d="M0 400H960M0 460H960"/></g><rect x="600" y="70" width="230" height="170" fill="#cfe3ea" stroke="#5e4028" stroke-width="14"/><path d="M715 70V240M600 155H830" stroke="#5e4028" stroke-width="9"/><path d="M150 350q0 88 130 88t130-88z" fill="#e8dcc4" stroke="#54402e" stroke-width="7"/><path d="${spoon}" fill="none" stroke="#eef1f3" stroke-width="22" stroke-linecap="round"/>`);
const face = (skin, hair, wear) => svg(180, 200, `<rect width="180" height="200" fill="#dfe6da"/><path d="M20 200q10-62 70-62t70 62z" fill="${wear}"/><ellipse cx="90" cy="88" rx="44" ry="52" fill="${skin}"/><path d="M42 82q0-58 48-58t48 58q-20-26-48-26t-48 26z" fill="${hair}"/><circle cx="73" cy="92" r="5"/><circle cx="107" cy="92" r="5"/><path d="M78 116q12 9 24 0" fill="none" stroke="#6b3a28" stroke-width="4"/>`);
export const PICTURES = Object.freeze({ '/art/s1.svg': kitchen('#e7b77a', 'M520 390V250a45 45 0 1 1-70 38'), '/art/s1b.svg': kitchen('#3d4d74', 'M500 200q90 60 0 200'), '/art/s2.svg': kitchen('#86a8a0', 'M520 390V230'), '/art/f1.svg': face('#f0c7a0', '#6a3b22', '#b5533a'), '/art/f2.svg': face('#e9bd98', '#2f3b52', '#4c7a86') });

const [A, B] = TOWN.npcs, clue = (i, from, more = {}) => ({ id: T.clues[i].id, name: T.clues[i].name, page: T.clues[i].page, hint: T.clues[i].hint, from, ...more });
const chapters = [{ chapter: 1, name: CH[0].name, done: true }, { chapter: 2 }, { chapter: 0 }]; // 第 2 章還沒拿到任何一頁：沒有章名
const people = [{ name: A.name, said: A.asks[1].text, face: '/art/f1.svg' }, { name: B.name, said: B.open, face: '/art/f2.svg' }];
export const BOOKS = Object.freeze({
  1: { chapter: 1, name: CH[0].name, page: 1, more: true, daysLeft: 18, chapters, puzzles: [{ question: T.puzzles[0].question, solved: true }], scenes: [{ id: 'S1', name: '空空的廚房', src: '/art/s1.svg', w: 960, h: 540, replay: true }, { id: 'S2', name: '沒有旁白的一張', src: '/art/s2.svg', w: 960, h: 540 }],
    clues: [clue(0, A.name, { people: [people[0]] }), clue(1, TOWN.npcs[2].name), clue(2, null, { fresh: true, people: [people[1]] })] },
  '1/2': { chapter: 1, name: CH[0].name, page: 2, more: false, chapters, puzzles: [], clues: [{ ...clue(3, A.name), id: 'C900', old: true }] },
  2: { chapter: 2, page: 1, more: false, chapters, puzzles: [{ question: T.puzzles[1].question, solved: false }], clues: [] },
  0: { chapter: 0, page: 1, more: false, chapters, puzzles: [], clues: [{ id: 'C801', name: '今天的湯', page: A.open, hint: A.asks[0].text, from: A.name, people: [people[0]] }, { id: 'C802', name: '村口的牌子', page: TOWN.npcs[2].open, from: B.name }] },
});
export const LINES = Object.freeze([{ text: T.clues[0].page }, { text: '湯匙躺在桌上，誰也沒碰它。昨晚廚房只有月光。', src: '/art/s1b.svg' }, { text: T.puzzles[0].text }]);
const CSS = ['liquid-glass', 'game-glass', 'hero-card', 'odin-story'], PAGE = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">${CSS.map(n => `<link rel="stylesheet" href="/${n}.css">`).join('')}</head><body style="margin:0;background:#345"><button id="was">原來的按鈕</button></body></html>`;

// overrides：改壞用的檔；books：換掉整份假手札；still：減少動態。回 { page, gets 載過的網址, errors, close }
export async function openJournal(browser, { view = UP, books = BOOKS, lines = LINES, overrides = {}, still = false, scale = 1, args = {}, start = true } = {}) {
  const ctx = await browser.newContext({ viewport: view, hasTouch: true, deviceScaleFactor: scale, reducedMotion: still ? 'reduce' : 'no-preference' }), page = await ctx.newPage(), gets = [], errors = []; page.setDefaultTimeout(8000); page.on('pageerror', e => errors.push(e.message));
  await page.route('http://localhost/**', route => {
    const path = new URL(route.request().url()).pathname; gets.push(path); if (path === '/') return route.fulfill({ contentType: 'text/html', body: PAGE }); if (PICTURES[path]) return route.fulfill({ contentType: 'image/svg+xml', body: PICTURES[path] });
    const name = path.slice(1); try { return route.fulfill({ contentType: TYPES[extname(name)] ?? 'application/octet-stream', body: overrides[name] ?? readFileSync(join(DASH, name)) }); } catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto('http://localhost/');
  await page.evaluate(async ([books, lines, args]) => {
    const { openStoryBook } = await import('/odin-story-book.mjs');
    const mark = async kind => { const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 27; c.height = 30; g.fillStyle = kind === 'main' ? '#ffc93d' : '#6fcfff'; g.beginPath(); g.ellipse(13, 13, 12, 12, 0, 0, 7); g.fill(); g.fillStyle = '#1c1c1c'; g.fillRect(11, 5, 5, 11); g.fillRect(11, 18, 5, 4); return c; }; // 占位的驚嘆號
    const w = window.w = { sent: [], done: 0, books, lines, fail: false }; w.open = () => { w.book = openStoryBook({ home: document.body, icon: mark, solve: () => true, done: () => { w.done++; }, ...args, send: async (op, body) => { w.sent.push([op, body]); if (w.fail) throw Object.assign(new Error('x'), { code: 'story_unknown' }); if (op === 'book') return w.books[`${body.chapter ?? 1}${body.page > 1 ? `/${body.page}` : ''}`]; if (op === 'scene') return { scene: { id: body.id, lines: w.lines } }; if (op === 'guide') return body.step === 1 ? { say: 'town', town: '測試村' } : { say: 'person', name: '阿匙' }; return { line: { text: '原來如此。' }, gained: [{ id: 'C003', name: '磁鐵路過廚房' }], solved: { chapter: 1, done: true, daysLeft: 18 } }; } }); };
    document.getElementById('was').addEventListener('click', () => w.open());
  }, [books, lines, args]);
  if (start) await page.click('#was'); if (start) await page.waitForFunction(() => document.querySelector('.story-book-body')?.style.transform && document.querySelector('.story-clue, .story-empty'));
  return { page, gets, errors, close: () => ctx.close() };
}
