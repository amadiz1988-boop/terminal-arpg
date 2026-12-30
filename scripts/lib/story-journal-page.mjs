// 手札的測試頁：真的 odin-story-book.mjs 和樣式，伺服器是假的；故事只用 scripts/fixtures/npc-story，圖是這裡畫的占位圖。
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';

const ROOT = join(import.meta.dirname, '../..'), DASH = join(ROOT, 'ops/ro-stack/dashboard'), TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css' };
export const UP = Object.freeze({ width: 390, height: 844 }), SIDE = Object.freeze({ width: 844, height: 390 });
const json = f => JSON.parse(readFileSync(join(ROOT, 'scripts/fixtures/npc-story', f), 'utf8')), T = json('clues.json'), CH = json('chapters.json').chapters, TOWN = json('towns/testmap.json');

// 占位圖：色塊加線條
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const kitchen = (sky, spoon) => svg(960, 540, `<rect width="960" height="540" fill="${sky}"/><rect y="350" width="960" height="190" fill="#8a5f3c"/><g stroke="#6f4a2c" stroke-width="5"><path d="M0 400H960M0 460H960"/></g><rect x="600" y="70" width="230" height="170" fill="#cfe3ea" stroke="#5e4028" stroke-width="14"/><path d="M715 70V240M600 155H830" stroke="#5e4028" stroke-width="9"/><path d="M150 350q0 88 130 88t130-88z" fill="#e8dcc4" stroke="#54402e" stroke-width="7"/><path d="${spoon}" fill="none" stroke="#eef1f3" stroke-width="22" stroke-linecap="round"/>`);
const face = (skin, hair, wear) => svg(180, 200, `<rect width="180" height="200" fill="#dfe6da"/><path d="M20 200q10-62 70-62t70 62z" fill="${wear}"/><ellipse cx="90" cy="88" rx="44" ry="52" fill="${skin}"/><path d="M42 82q0-58 48-58t48 58q-20-26-48-26t-48 26z" fill="${hair}"/><circle cx="73" cy="92" r="5"/><circle cx="107" cy="92" r="5"/><path d="M78 116q12 9 24 0" fill="none" stroke="#6b3a28" stroke-width="4"/>`);
export const PICTURES = Object.freeze({ '/art/s1.svg': kitchen('#e7b77a', 'M520 390V250a45 45 0 1 1-70 38'), '/art/s2.svg': kitchen('#86a8a0', 'M520 390V230'), '/art/f1.svg': face('#f0c7a0', '#6a3b22', '#b5533a'), '/art/f2.svg': face('#e9bd98', '#2f3b52', '#4c7a86') });

// 底圖的占位：看得出每一張接在哪裡就好；真的圖不進公開倉庫
const flat = (w, h, fill, more = '') => svg(w, h, `<rect width="${w}" height="${h}" fill="${fill}"/>${more}`);
export const ART = Object.freeze({ page: '/art/page.svg', spread: '/art/spread.svg', frame: '/art/frame.svg', tape: '/art/tape.svg', tab: '/art/tab.svg', seal: '/art/seal.svg', cover: '/art/cover.svg', marks: '/art/marks.svg' });
const DRAWN = { [ART.page]: flat(768, 1344, '#e9dfc8', '<rect width="110" height="1344" fill="#bfae8c"/><rect x="600" width="60" height="230" fill="#8d3b30"/><path d="M688 1344L768 1164V1344z" fill="#a9977a"/>'), [ART.spread]: flat(1344, 768, '#e9dfc8', '<rect x="652" width="40" height="768" fill="#bfae8c"/>'), [ART.frame]: svg(384, 384, '<rect x="10" y="10" width="364" height="364" rx="4" fill="#fbf8f0"/>'), [ART.tape]: svg(256, 96, '<rect x="6" y="14" width="244" height="68" fill="#cdb98c" fill-opacity=".85"/>'), [ART.tab]: svg(256, 128, '<path d="M4 128V24Q4 4 24 4H232Q252 4 252 24V128z" fill="#f6f2ea"/>').replace('<svg ', '<svg preserveAspectRatio="none" '), [ART.seal]: svg(192, 192, '<circle cx="96" cy="96" r="84" fill="#8a2c24"/><circle cx="96" cy="96" r="56" fill="none" stroke="#5f1a14" stroke-width="8"/>'), [ART.cover]: flat(768, 1344, '#243238'), [ART.marks]: svg(1344, 192, Array.from({ length: 7 }, (_, i) => `<circle cx="${96 + i * 192}" cy="96" r="${40 + i * 8}" fill="none" stroke="#2b1d14" stroke-width="14"/>`).join('')), '/art/piece1.svg': svg(366, 798, '<path d="M20 620H346V770H20z" fill="none" stroke="#2b1d14" stroke-width="6"/>') };

const [A, B] = TOWN.npcs, clue = (i, from, more = {}) => ({ id: T.clues[i].id, name: T.clues[i].name, page: T.clues[i].page, hint: T.clues[i].hint, from, ...more });
const chapters = [{ chapter: 1, name: CH[0].name, done: true }, { chapter: 2 }, { chapter: 0 }]; // 第 2 章還沒拿到任何一頁：沒有章名
const who = (p, key, text) => ({ who: { npc: p.id ?? key, key, name: p.name, said: { text } } }), byA = who(A, '9001', A.asks[1].text), byB = who(B, 'testmap:?:10,10', B.open);
export const FACES = Object.freeze({ 9001: '/art/f1.svg', 'testmap:?:10,10': '/art/f2.svg' });
export const BOOKS = Object.freeze({
  1: { chapter: 1, name: CH[0].name, page: 1, more: true, daysLeft: 18, chapters, puzzles: [{ question: T.puzzles[0].question, solved: true }], films: [{ id: 'F00', poster: '/art/s1.svg', art: { as: 'drawn', box: [0, 0, 900, 540] } }, { id: 'F01', poster: '/art/s2.svg' }],
    clues: [clue(0, A.name, byA), clue(1, TOWN.npcs[2].name), clue(2, null, { ...byB, film: 'F01' })] },
  '1/2': { chapter: 1, name: CH[0].name, page: 2, more: false, chapters, puzzles: [], clues: [{ ...clue(3, A.name), id: 'C900', old: true }] },
  2: { chapter: 2, page: 1, more: false, chapters, puzzles: [{ question: T.puzzles[1].question, solved: false }], clues: [] },
  0: { chapter: 0, page: 1, more: false, chapters, puzzles: [], clues: [{ id: 'C801', name: '今天的湯', page: A.open, hint: A.asks[0].text, from: A.name, ...byA }, { id: 'C802', name: '村口的牌子', page: TOWN.npcs[2].open, from: B.name }] },
});
export const FILM = Object.freeze({ seconds: 9, lines: [{ at: 0.1, text: T.clues[0].page }, { at: 3, text: '湯匙躺在桌上，誰也沒碰它。昨晚廚房只有月光。' }, { at: 6, text: T.puzzles[0].text }] });
// 字型網站的替身：真的一個字型檔（套件裡現成的），不連外網
const VIEWER = join(ROOT, 'node_modules/playwright-core/lib/vite/traceViewer'), GLYPHS = () => readFileSync(join(VIEWER, readdirSync(VIEWER).find(f => f.endsWith('.ttf'))));
const CSS = ['liquid-glass', 'game-glass', 'hero-card', 'odin-story'], PAGE = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">${CSS.map(n => `<link rel="stylesheet" href="/${n}.css">`).join('')}</head><body style="margin:0;background:#345"><button id="was">原來的按鈕</button></body></html>`;

// art：--journal-* 要接哪張圖（{ page: '/art/page.svg' }）；film：重看時伺服器回的（null＝不給看）；overrides：改壞用的檔；books：換掉整份假手札；still：當成不會動畫的舊瀏覽器（直接換頁、沒有封面）。回 { page, gets 載過的網址, errors, close }
export async function openJournal(browser, { view = UP, books = BOOKS, film = FILM, art = {}, overrides = {}, still = false, scale = 1, args = {}, start = true, serif = null, paper = false, me = null, seen = true } = {}) { // me：{ id, name }，有給才有扉頁、序、目錄；seen：以前開過（從章名那一頁開始、序不再滲墨）； paper：會彎的紙（顯示卡）開著；不開就是簡單的翻法。 serif：字型網站幾毫秒才回（null＝連不上）
  const ctx = await browser.newContext({ viewport: view, hasTouch: true, deviceScaleFactor: scale }), page = await ctx.newPage(), gets = [], errors = []; if (still) await page.addInitScript(() => { Element.prototype.animate = undefined; }); if (!paper) await page.addInitScript(() => { delete window.WebGL2RenderingContext; }); if (me && seen) await page.addInitScript(id => { if (!localStorage.getItem(`ro.story.at.${id}`)) { localStorage.setItem(`ro.story.at.${id}`, '{"c":1,"n":0,"id":""}'); localStorage.setItem(`ro.story.at.${id}.ink`, '1'); } }, me.id); page.setDefaultTimeout(8000); page.on('pageerror', e => errors.push(e.message));
  await page.route('http://localhost/**', route => {
    const path = new URL(route.request().url()).pathname; gets.push(path); if (path === '/') return route.fulfill({ contentType: 'text/html', body: PAGE.replace('</head>', `<style>.story-book{${Object.entries(art).map(([k, v]) => `--journal-${k}:url("${v}");`).join('')}}</style></head>`) }); const drawn = PICTURES[path] ?? DRAWN[path]; if (drawn) return route.fulfill({ contentType: 'image/svg+xml', body: drawn });
    const name = path.slice(1); try { return route.fulfill({ contentType: TYPES[extname(name)] ?? 'application/octet-stream', body: overrides[name] ?? readFileSync(join(DASH, name)) }); } catch { return route.fulfill({ status: 404, body: '' }); }
  });
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, async route => { const url = route.request().url(); gets.push(url); if (serif === null) return route.abort(); if (url.includes('googleapis')) return route.fulfill({ contentType: 'text/css', body: [400, 700].map(w => `@font-face{font-family:"Noto Serif TC";font-weight:${w};font-display:swap;src:url(https://fonts.gstatic.com/s/a.ttf)}`).join('') }); await new Promise(ok => { setTimeout(ok, serif); }); return route.fulfill({ contentType: 'font/ttf', headers: { 'access-control-allow-origin': '*' }, body: GLYPHS() }).catch(() => {}); });
  await page.goto('http://localhost/');
  await page.evaluate(async ([books, film, args, faces, films]) => {
    const { openStoryBook } = await import('/odin-story-book.mjs');
    const mark = async kind => { const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 27; c.height = 30; g.fillStyle = kind === 'main' ? '#ffc93d' : '#6fcfff'; g.beginPath(); g.ellipse(13, 13, 12, 12, 0, 0, 7); g.fill(); g.fillStyle = '#1c1c1c'; g.fillRect(11, 5, 5, 11); g.fillRect(11, 18, 5, 4); return c; }; // 占位的驚嘆號
    const w = window.w = { sent: [], done: 0, books, film, fail: false }; w.open = () => { w.book = openStoryBook({ home: document.body, icon: mark, solve: () => true, done: () => { w.done++; }, face: async key => faces[key] ?? null, ...args, send: async (op, body) => { w.sent.push([op, body]); if (w.fail) throw Object.assign(new Error('x'), { code: 'story_unknown' }); if (op === 'book') return w.books[`${body.chapter ?? 1}${body.page > 1 ? `/${body.page}` : ''}`]; if (op === 'film') { const film = films.find(f => f.id === body.film); if (!film || !w.film) throw Object.assign(new Error('x'), { code: 'story_film' }); return { film: { ...film, ...w.film } }; } if (op === 'guide') return body.step === 1 ? { say: 'town', town: '測試村' } : { say: 'person', name: '阿匙' }; return { line: { text: '原來如此。' }, gained: [{ id: 'C003', name: '磁鐵路過廚房' }], solved: { chapter: 1, done: true, daysLeft: 18 } }; } }); };
    document.getElementById('was').addEventListener('click', () => w.open());
  }, [books, film, { me, ...args }, FACES, Object.values(books).flatMap(b => b.films ?? [])]);
  if (start) { await page.evaluate(() => { const was = document.getElementById('was'); was.focus(); was.click(); }); await page.waitForFunction(() => document.querySelector('.story-book-body')?.style.transform && document.querySelector('.story-clue, .story-empty'), null, { polling: 50 }); } // 不靠每一格的回呼：機器忙的時候瀏覽器會好幾秒不給
  return { page, gets, errors, close: () => ctx.close() };
}
