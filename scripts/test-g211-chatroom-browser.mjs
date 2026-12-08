// G8L-211 chat room P1 (Web) in real Chromium: the real chat-room.mjs / chat-room.css / odin-explore.mjs / game-glass.css under a fake host
// whose answers have Native's shapes (persistent_agent_chatroom.hpp chat_event / member_event, the chatroom field {chatId,title,limit,users,
// public,owner}, command outcomes CONFIRMED / REJECTED + reason). Covers ChatRoomCreate (validation, refusal reason, payload), the field opening
// and closing the window, room events leaving the feed, the own line's pending bubble replaced by its receipt, the 12/08 sound rule (someone
// else entering / leaving; never one's own), leave, the stick locked in a room (nothing sent), portrait and landscape, text contrast >= 4.5:1.
// G211_ROOM_BROWSER_MUTANT=<name> serves one mutated file.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import test, { after, before } from 'node:test';
import { chromium } from 'playwright';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
export const MUTANTS = Object.freeze({
  'room.take-keeps-room': ['if (!isChatroomEvent(entry)) { rest.push(entry); continue; }', 'rest.push(entry); if (!isChatroomEvent(entry)) continue;', 'chat-room.mjs'],
  'room.pending-duplicates': ['if (pending) { pending.pending = false; pending.at = entry.at; seen.add(entry.commandId); return; }', '', 'chat-room.mjs'],
  'room.no-read-back': ["else if (outcome.outcome === 'CONFIRMED') host.readBack();", '', 'chat-room.mjs'],
  'room.no-client-check': ['if (refusal) { err.textContent = text(refusal); return; }', '', 'chat-room.mjs'],
  'room.other-room-lines': ['if (entry.chatId !== undefined && entry.chatId !== room.chatId) return;', '', 'chat-room.mjs'],
  'room.create-anywhere': ["if (!host.canCreate()) { host.status?.(text('CHATROOM_NOT_ALLOWED_HERE')); return; }", '', 'chat-room.mjs'],
  'room.sound-ignored': ['if (sound) host.play(sound);', '', 'chat-room.mjs'],
  'room.window-stays': ['sheet.hidden = !(inRoom && expanded);', 'sheet.hidden = !expanded;', 'chat-room.mjs'],
  'explore.stick-in-room': ['if (!shown || room || pointer !== null || press !== null) return;', 'if (!shown || pointer !== null || press !== null) return;', 'odin-explore.mjs'], // 12/08 explore touch: || press
  'explore.keys-in-room': ["(!shown || room || typing(event.target))", '(!shown || typing(event.target))', 'odin-explore.mjs'],
  'css.pale-sub': ['--cr-sub: #42536a;', '--cr-sub: #9aa6b4;', 'chat-room.css'],
});
const mutant = process.env.G211_ROOM_BROWSER_MUTANT ? MUTANTS[process.env.G211_ROOM_BROWSER_MUTANT] : null;
if (process.env.G211_ROOM_BROWSER_MUTANT && !mutant) throw new Error(`unknown mutant ${process.env.G211_ROOM_BROWSER_MUTANT}`);
const serve = (file) => {
  const body = readFileSync(file);
  if (!mutant || file !== join(DASH, mutant[2])) return body;
  const text = body.toString('utf8');
  if (text.split(mutant[0]).length !== 2) throw new Error(`mutation anchor: ${mutant[0]}`);
  return text.replace(mutant[0], () => mutant[1]);
};
// The page: the game frame with the dock's key, the explore layer on an open eye, and the room under a fake host.
const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/game-glass.css"><link rel="stylesheet" href="/chat-room.css">
<body style="margin:0;background:#000"><div id="game" style="position:fixed;inset:0">
<section class="combat-window odin-eye-full" data-odin-eye="open" style="position:fixed;inset:0"></section></div><script type="module">
import { mountChatRoom } from '/chat-room.mjs';
import { createOdinExplore } from '/odin-explore.mjs';
const T = window.__t = { posts: [], walks: [], plays: [], reads: 0, status: '', canCreate: true, pending: new Map(), n: 0 };
const key = document.createElement('button'); key.id = 'chatRoomOpen'; key.style.cssText = 'position:fixed;top:8px;left:8px;z-index:41'; key.textContent = '開聊天室'; document.getElementById('game').append(key);
window.__room = mountChatRoom({ doc: document, randomUUID: () => '00000000-0000-4000-8000-' + String(++T.n).padStart(12, '0'),
  scope: () => ({ isCurrent: () => true }),
  follow: (commandId) => new Promise((ok) => T.pending.set(commandId, ok)),
  api: async (path, init) => { const body = JSON.parse(init.body); T.posts.push({ path, body }); return { commandId: body.commandId, status: 'QUEUED' }; },
  reasonText: (code) => ({ CHATROOM_NOT_ENOUGH_ZENY: '金錢不足' })[code] ?? code,
  self: () => 'Me', play: (kind) => T.plays.push(kind), canCreate: () => T.canCreate, readBack: () => { T.reads += 1; },
  status: (text) => { T.status = text; } });
window.__x = createOdinExplore({ win: document.querySelector('.combat-window'), charId: () => 1, viewerToken: () => 't',
  post: (cid, body) => { T.walks.push(body); return Promise.resolve({}); } });
window.__x.update({ allowed: true, near: [{ id: 7, dst: 'prt_in', d: 2 }] });
window.__settle = (commandId, outcome, code) => { T.pending.get(commandId)?.({ outcome, code }); T.pending.delete(commandId); };
window.__ready = true;
</script>`;

let server, browser, base;
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(PAGE); return; }
    const file = resolve(DASH, `.${decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(DASH) || !TYPES[extname(file)]) { res.writeHead(404); res.end(); return; }
    try { const body = serve(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await new Promise((ok) => server ? server.close(ok) : ok()); });

async function open(viewport = { width: 390, height: 844 }) {
  const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto(base);
  await page.waitForFunction(() => window.__ready, null, { timeout: 30000 });
  return page;
}
const t = (page) => page.evaluate(() => ({ ...window.__t, pending: [...window.__t.pending.keys()] }));
const ROOM = { chatId: 9001, title: '收 傑勒比', limit: 8, users: 1, public: false, owner: true };
const enterRoom = (page, room = ROOM) => page.evaluate((r) => window.__room.state({ chatroom: r }), room);
const take = (page, events) => page.evaluate((e) => window.__room.take(e), events);
const lines = (page) => page.$$eval('#chatRoom .chat-room-feed > *', (rows) => rows.map((row) => ({ cls: row.className, text: row.textContent })));

test('ChatRoomCreate: only where Native allows; client checks; the Native payload; a refusal reads in words; the field opens the window', async () => {
  const page = await open();
  await page.evaluate(() => { window.__t.canCreate = false; });
  await page.click('#chatRoomOpen');
  assert.equal(await page.isHidden('.chat-room-scrim'), true);
  assert.match((await t(page)).status, /才能開聊天室/);
  await page.evaluate(() => { window.__t.canCreate = true; });
  await page.click('#chatRoomOpen');
  assert.equal(await page.isVisible('.chat-room-dialog'), true);
  assert.deepEqual(await page.$$eval('[data-seg=limit] button', (b) => b.map((x) => x.textContent)), ['2', '4', '8', '12', '20']);
  await page.click('.chat-room-ok');
  assert.equal(await page.textContent('.chat-room-err'), '請輸入聊天室的名稱');
  await page.fill('input[name=title]', '一'.repeat(13));
  assert.equal(await page.textContent('label .count'), '39/36');
  await page.click('.chat-room-ok');
  assert.match(await page.textContent('.chat-room-err'), /太長/);
  assert.deepEqual((await t(page)).posts, [], 'nothing is sent for a client refusal');
  await page.fill('input[name=title]', '  收 傑勒比 ');
  await page.click('[data-seg=limit] [data-value="8"]');
  await page.click('[data-seg=type] [data-value=password]');
  assert.equal(await page.isVisible('.chat-room-pass'), true);
  await page.fill('input[name=password]', 'abc');
  await page.click('.chat-room-ok');
  let s = await t(page);
  assert.deepEqual(s.posts.map((p) => [p.path, { ...p.body, commandId: undefined }]),
    [['/api/social', { action: 'chatroom', op: 'create', title: '收 傑勒比', limit: 8, public: false, password: 'abc', commandId: undefined }]]);
  assert.equal(await page.isDisabled('.chat-room-ok'), true, 'busy while Native answers');
  await page.evaluate((id) => window.__settle(id, 'REJECTED', 'CHATROOM_NOT_ENOUGH_ZENY'), s.pending[0]);
  await page.waitForFunction(() => document.querySelector('.chat-room-err').textContent === '金錢不足');
  assert.equal(await page.isEnabled('.chat-room-ok'), true);
  await page.click('.chat-room-ok');
  s = await t(page);
  await enterRoom(page); // Native's field arrives before the outcome
  assert.equal(await page.isHidden('.chat-room-scrim'), true);
  await page.evaluate((id) => window.__settle(id, 'CONFIRMED'), s.pending[0]);
  assert.equal(await page.isVisible('#chatRoom'), true);
  assert.equal(await page.textContent('#chatRoom .chat-room-title .t'), '收 傑勒比');
  assert.equal(await page.textContent('#chatRoom .chat-room-title small'), '1/8');
  assert.deepEqual(await lines(page), [{ cls: 'chat-room-sys', text: '你已開啟「收 傑勒比」' }]);
  assert.deepEqual(await page.$$eval('.chat-room-mem', (m) => m.map((x) => [x.className, x.textContent])), [['chat-room-mem owner me', '我']]);
  await page.context().close();
});

test('room events: they leave the feed; members come and go; the sound is someone else\'s entering / leaving only', async () => {
  const page = await open();
  await enterRoom(page);
  const rest = await take(page, [
    { type: 'chat', channel: 'public', sender: 'Area', message: 'hi', at: Date.now() },
    { type: 'chatroom', kind: 'enter', chatId: 9001, name: 'Me', self: true, users: 1 },
    { type: 'chatroom', kind: 'enter', chatId: 9001, name: 'Ann', self: false, users: 2 },
    { type: 'chat', channel: 'chatroom', sender: 'Ann', message: '安安', at: Date.now(), chatId: 9001 },
    { type: 'chat', channel: 'chatroom', sender: 'Bob', message: 'other room', at: Date.now(), chatId: 77 },
    { type: 'emotion', sender: 'Area' },
  ]);
  assert.deepEqual(rest.map((e) => e.type), ['chat', 'emotion'], 'the feed keeps only what is not the room\'s');
  assert.equal(rest[0].channel, 'public');
  assert.deepEqual((await t(page)).plays, ['enter'], 'own enter is silent');
  assert.equal(await page.textContent('#chatRoom .chat-room-title small'), '2/8');
  assert.deepEqual((await lines(page)).map((l) => l.text.replace(/\d\d:\d\d/, '')), ['你已開啟「收 傑勒比」', '(Ann) 進入聊天室', 'Ann安安']);
  await take(page, [{ type: 'chatroom', kind: 'kick', chatId: 9001, name: 'Ann', self: false, users: 1 },
    { type: 'chatroom', kind: 'enter', chatId: 9001, name: 'Cy', self: false, users: 2 },
    { type: 'chatroom', kind: 'exit', chatId: 9001, name: 'Cy', self: false, users: 1 },
    { type: 'chatroom', kind: 'exit', chatId: 77, name: 'Zed', self: false, users: 3 }]);
  assert.deepEqual((await t(page)).plays, ['enter', 'leave', 'enter', 'leave']);
  assert.deepEqual(await page.$$eval('.chat-room-mem', (m) => m.map((x) => x.textContent)), ['我']);
  assert.equal(await page.textContent('#chatRoom .chat-room-title small'), '1/8');
  await page.context().close();
});

test('own line: pending bubble, one public chat command, read back once, the receipt replaces it; a refusal stays as an error bubble', async () => {
  const page = await open();
  await enterRoom(page);
  await page.fill('.chat-room-input', '大家好');
  await page.press('.chat-room-input', 'Enter');
  let s = await t(page);
  assert.deepEqual(s.posts.map((p) => ({ ...p.body, commandId: undefined })), [{ action: 'chat', channel: 'public', message: '大家好', commandId: undefined }]);
  assert.equal((await lines(page)).at(-1).cls, 'chat-room-msg me pending');
  const commandId = s.posts[0].body.commandId;
  await page.evaluate((id) => window.__settle(id, 'CONFIRMED'), commandId);
  await page.waitForFunction(() => window.__t.reads === 1);
  const receipt = { type: 'chat', channel: 'chatroom', sender: 'Me', message: '大家好', at: Date.now(), commandId, own: true };
  await take(page, [receipt]);
  await take(page, [receipt]); // a feed reset reads it again
  let rows = await lines(page);
  assert.deepEqual(rows.map((r) => r.cls), ['chat-room-sys', 'chat-room-msg me']);
  await page.fill('.chat-room-input', '再一句');
  await page.press('.chat-room-input', 'Enter');
  s = await t(page);
  await page.evaluate((id) => window.__settle(id, 'REJECTED', 'CHAT_RATE_LIMITED'), s.posts[1].body.commandId);
  await page.waitForFunction(() => document.querySelector('#chatRoom .chat-room-feed > :last-child').classList.contains('error'));
  rows = await lines(page);
  assert.match(rows.at(-1).text, /再一句（CHAT_RATE_LIMITED）/);
  assert.equal((await t(page)).reads, 1);
  await page.context().close();
});

test('leave and fold: leave sends op leave, the field closing hides everything; fold gives a chip', async () => {
  const page = await open();
  await enterRoom(page);
  await page.click('.chat-room-fold');
  assert.equal(await page.isHidden('#chatRoom'), true);
  assert.match(await page.textContent('.chat-room-chip'), /收 傑勒比・1\/8/);
  await page.click('.chat-room-chip');
  assert.equal(await page.isVisible('#chatRoom'), true);
  assert.equal(await page.evaluate(() => document.body.classList.contains('chat-room-open')), true);
  await page.click('.chat-room-leave');
  const s = await t(page);
  assert.deepEqual(s.posts.map((p) => ({ ...p.body, commandId: undefined })), [{ action: 'chatroom', op: 'leave', commandId: undefined }]);
  await page.evaluate(() => window.__room.state({ chatroom: null }));
  assert.equal(await page.isHidden('#chatRoom'), true);
  assert.equal(await page.isHidden('.chat-room-dock'), true);
  assert.equal(await page.evaluate(() => document.body.classList.contains('in-chat-room')), false);
  assert.equal((await t(page)).status, '已離開聊天室');
  await page.evaluate(() => window.__room.state({ character: {} })); // a delta without the field changes nothing
  assert.equal(await page.isHidden('#chatRoom'), true);
  await page.context().close();
});

test('stick: locked in a room (note shown, enter card gone, no walk sent); back after leaving', async () => {
  const page = await open();
  await page.evaluate(() => window.__x.room(true, '在聊天室中・離開後才能移動'));
  assert.equal(await page.isVisible('.odin-explore-room'), true);
  assert.equal(await page.textContent('.odin-explore-room'), '在聊天室中・離開後才能移動');
  assert.equal(await page.isHidden('.odin-explore-enter'), true);
  const box = await page.$eval('.odin-explore-stick', (n) => { const b = n.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  const drag = async () => {
    await page.mouse.move(box.x, box.y); await page.mouse.down(); await page.mouse.move(box.x, box.y - 50, { steps: 4 });
    await page.waitForTimeout(400); await page.mouse.up();
  };
  await drag();
  await page.keyboard.down('KeyW'); await page.waitForTimeout(300); await page.keyboard.up('KeyW');
  assert.deepEqual((await t(page)).walks, []);
  await page.evaluate(() => window.__x.room(false));
  assert.equal(await page.isHidden('.odin-explore-room'), true);
  await drag();
  assert.ok((await t(page)).walks.length > 0, 'the stick walks again');
  await page.context().close();
});

// Relative luminance contrast of each text against its own plate, the plate laid over black and over white (any game art).
async function contrasts(page) {
  return page.evaluate(() => {
    const rgba = (text) => { const m = text.match(/rgba?\(([^)]+)\)/); if (!m) return null; const v = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v[3] ?? 1]; };
    const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const over = (top, under) => top.slice(0, 3).map((c, i) => c * top[3] + under[i] * (1 - top[3]));
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const plates = (node) => {
      for (let at = node; at && at !== document.body; at = at.parentElement) {
        const style = getComputedStyle(at);
        const stops = [...style.backgroundImage.matchAll(/rgba?\([^)]+\)/g)].map((m) => rgba(m[0]));
        if (stops.length) return stops;
        const bg = rgba(style.backgroundColor);
        if (bg && bg[3] >= 0.5) return [bg];
      }
      return [];
    };
    const out = [];
    for (const node of document.querySelectorAll('#chatRoom *, .chat-room-dock *, .chat-room-scrim *, .odin-explore-room')) {
      if (!node.offsetParent && getComputedStyle(node).position !== 'fixed') continue;
      if (![...node.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue;
      const ink = rgba(getComputedStyle(node).color);
      const list = plates(node);
      const worst = Math.min(...list.flatMap((plate) => [[0, 0, 0], [255, 255, 255]].map((art) => ratio(over(ink, over(plate, art)), over(plate, art)))));
      out.push({ text: node.textContent.trim().slice(0, 16), cls: node.className, worst: list.length ? worst : 0 });
    }
    return out;
  });
}

for (const [name, viewport] of [['portrait', { width: 390, height: 844 }], ['landscape', { width: 844, height: 390 }]]) {
  test(`layout ${name}: the window fits the screen, every text >= 4.5:1 on its plate`, async () => {
    const page = await open(viewport);
    await enterRoom(page);
    await take(page, [{ type: 'chatroom', kind: 'enter', chatId: 9001, name: 'Ann', self: false, users: 2 },
      { type: 'chat', channel: 'chatroom', sender: 'Ann', message: '安安，要一起打嗎', at: Date.now(), chatId: 9001 }]);
    await page.fill('.chat-room-input', '好');
    await page.press('.chat-room-input', 'Enter');
    await page.evaluate(() => window.__x.room(true, '在聊天室中・離開後才能移動'));
    const box = await page.$eval('#chatRoom', (n) => n.getBoundingClientRect().toJSON());
    assert.ok(box.left >= 0 && box.top >= 0 && box.right <= viewport.width && box.bottom <= viewport.height, JSON.stringify(box));
    if (name === 'landscape') assert.ok(box.width <= viewport.width * 0.5, 'a right-hand panel, the scene stays visible');
    else assert.ok(box.height <= viewport.height * 0.6, 'a bottom sheet, the scene stays visible');
    const all = await contrasts(page);
    assert.ok(all.length >= 6, JSON.stringify(all));
    for (const row of all) assert.ok(row.worst >= 4.5, JSON.stringify(row));
    await page.context().close();
  });
}
