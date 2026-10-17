#!/usr/bin/env node
// G8L-211 P-SOCIAL S4: synthetic browser check of the mail tab (Windows, local Chrome, own temp profile).
// No DB, Native, Dashboard or Production: a local server serves the real mail modules and the real
// auctionService.mailbox() over fixture rows (real asset index). Drives headless Chrome over CDP:
//   open the tab -> rows visible (ms, long tasks), read -> badge follows, delete -> badge follows,
//   GET /api/auction/mail once, no snapshot/summary GET.
//   node scripts/test-mail-read-only-browser.mjs [--out <result.json>] [--screenshot <file.png>]
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAuctionService } from '../ops/ro-stack/auction-service.mjs';

const argv = process.argv.slice(2);
const arg = (name) => { const i = argv.indexOf('--' + name); return i >= 0 ? argv[i + 1] : null; };
const root = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const app = readFileSync(new URL('app.js', root), 'utf8');
const badgeSource = app.slice(app.indexOf('function renderAuctionMailBadge('), app.indexOf("window.addEventListener('auction:mail-summary', renderAuctionMailBadge);"));
const hex = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('hex');
const account = { accountId: 900001, characterId: 900101 };
const mails = [
  { id: '3', sender_kind: 'SYSTEM', sender_name: '拍賣場', title: '@auction.bought', body: JSON.stringify({ nameid: 1201, amount: 1, total: 900 }), read: 0, starred: 0, createdAt: 1760700300, protected: true },
  { id: '2', sender_kind: 'PLAYER', sender_name: '阿修羅', title: '哈囉', body: '週末見', read: 1, starred: 0, createdAt: 1760700200, protected: false },
  { id: '1', sender_kind: 'SYSTEM', sender_name: '拍賣場', title: '@auction.sold', body: JSON.stringify({ nameid: 501, amount: 3, total: 300, tax: 15, net: 285 }), read: 0, starred: 1, createdAt: 1760700100, protected: false },
];
const attachments = [{ id: '31', mailId: '3', kind: 'ITEM', itemId: 1201, amount: 1, uniqueId: '77', itemJson: '{"refine":4,"cards":[0,0,0,0]}', zeny: 0, state: 'UNCLAIMED', version: '1', frozen: false }];
const sqlFake = async (q) => {
  if (q.includes("'liveRevision'")) return hex({ charId: account.characterId, accountId: account.accountId, name: '測試員', revision: '5', liveRevision: '5', characterRevision: '5', inventoryGeneration: '3', zeny: 1000, map: 'g8l_hub', resident: 1, owner: 'SERVER_AGENT', ageMs: 10 });
  if (/FROM g8l_mail_attachment a JOIN g8l_mail m/.test(q)) return attachments.filter((a) => mails.some((m) => m.id === a.mailId)).map(hex).join('\n');
  if (/FROM g8l_mail m WHERE/.test(q)) return mails.map(hex).join('\n');
  return '';
};
const service = createAuctionService({ sql: sqlFake, pool: null, wake() {}, character: () => { throw Error('snapshot character read used'); } });
const gets = {};
const page = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mail synthetic</title>
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/mail-panel.css">
<main id="game"><nav class="tabs"><button data-tab="mail">郵件<span id="mainMailBadge" aria-label="郵件提醒"></span></button></nav>
<section id="mail" class="panel"><div class="window"><div class="titlebar">郵件</div><div id="mailPanel" class="mail-panel" aria-live="polite"></div></div></section></main>
<script>${badgeSource}
window.addEventListener('auction:mail-summary', renderAuctionMailBadge);
window.__summaries = []; window.addEventListener('auction:mail-summary', (e) => window.__summaries.push(e.detail));
document.querySelector('[data-tab="mail"]').addEventListener('click', () => { document.querySelector('#mail').classList.add('active'); window.__openAt = performance.now(); });
new MutationObserver(() => { if (!window.__rowsAt && document.querySelectorAll('#mailPanel .mail-row').length) window.__rowsAt = performance.now(); })
  .observe(document.querySelector('#mailPanel'), { childList: true, subtree: true });
window.dispatchEvent(new CustomEvent('auction:mail-summary', { detail: { count: 3, unread: 2 } }));
</script>
<script type="module" src="/mail-panel.mjs?v=g211-s4-mail-read"></script></html>`;
const files = new Set(['/styles.css', '/mail-panel.css', '/mail-panel.mjs', '/auction-client.mjs', '/auction-contract.mjs', '/command-wait.mjs', '/state-write.mjs']);
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), path = url.pathname;
  const json = (code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  try {
    if (req.method === 'GET') gets[path] = (gets[path] ?? 0) + 1;
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(page); }
    if (path === '/favicon.ico' || path.startsWith('/ro/')) { res.writeHead(204); return res.end(); } // UI art is not part of this check
    if (files.has(path)) { res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' }); return res.end(readFileSync(new URL(path.slice(1), root))); }
    if (path === '/api/auction/mail' && req.method === 'GET') return json(200, await service.mailbox(account));
    if (path === '/api/auction/mail/meta' && req.method === 'POST') {
      let body = ''; for await (const chunk of req) body += chunk;
      const { id, action, value } = JSON.parse(body), i = mails.findIndex((m) => m.id === String(id));
      if (i < 0) return json(409, { code: 'MAIL_PROTECTED_OR_MISSING' });
      if (action === 'delete') mails.splice(i, 1); else mails[i][action === 'read' ? 'read' : 'starred'] = value ? 1 : 0;
      return json(200, { confirmed: true });
    }
    json(404, { code: 'not_found' });
  } catch (error) { json(500, { code: error.message }); }
});
await service.mailbox(account); // warm: a running Dashboard has the asset index loaded already
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = mkdtempSync(join(tmpdir(), 'g211-s4-mail-'));
const cdpPort = 19700 + Math.floor(Math.random() * 200);
const chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', '--disable-gpu', '--no-sandbox',
  `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, '--window-size=1280,900', 'about:blank'], { windowsHide: true });
const wait = async (read, ok = Boolean, timeoutMs = 15000) => {
  const deadline = Date.now() + timeoutMs; let value;
  while (Date.now() < deadline) { value = await read(); if (ok(value)) return value; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error('wait timed out: ' + JSON.stringify(value));
};
let result;
try {
  await wait(async () => { try { return (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).ok; } catch { return false; } });
  const target = await (await fetch(`http://127.0.0.1:${cdpPort}/json/new?about:blank`, { method: 'PUT' })).json();
  const socket = new WebSocket(target.webSocketDebuggerUrl), pending = new Map(), errors = []; let seq = 0;
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text);
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text);
  };
  await new Promise((r) => { socket.onopen = r; });
  const call = (method, params = {}) => new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); socket.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => (await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
  await call('Runtime.enable'); await call('Log.enable'); await call('Page.enable');
  await call('Page.addScriptToEvaluateOnNewDocument', { source: "window.__long=[];try{new PerformanceObserver(l=>{for(const e of l.getEntries())window.__long.push(Math.round(e.duration))}).observe({type:'longtask',buffered:true})}catch{}" });
  await call('Page.navigate', { url: origin + '/' });
  await wait(() => evaluate("document.readyState==='complete' && document.querySelector('#mainMailBadge').textContent==='●'"));
  const badgeBefore = await evaluate("document.querySelector('#mainMailBadge').textContent");
  await evaluate("document.querySelector('[data-tab=\"mail\"]').click()");
  await wait(() => evaluate("document.querySelectorAll('#mailPanel .mail-row').length === 3"));
  const openMs = await evaluate('Math.round((window.__rowsAt - window.__openAt) * 10) / 10');
  const titles = await evaluate("[...document.querySelectorAll('#mailPanel .mail-row-title')].map(n => n.textContent)");
  const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const button = (text) => evaluate(`[...document.querySelectorAll('#mailPanel button')].find(b => b.textContent === ${JSON.stringify(text)}).click()`);
  await click('#mailPanel .mail-row[data-mail-id="1"]');
  await wait(() => evaluate('window.__summaries.length === 2'));
  const afterRead1 = await evaluate("({badge: document.querySelector('#mainMailBadge').textContent, summary: window.__summaries.at(-1)})");
  const reader = await evaluate("({title: document.querySelector('.mail-reader-title')?.textContent, body: document.querySelector('.mail-reader-body')?.textContent})");
  await button('← 信件列表');
  await click('#mailPanel .mail-row[data-mail-id="3"]');
  await wait(() => evaluate('window.__summaries.length === 3'));
  const afterRead3 = await evaluate("({badge: document.querySelector('#mainMailBadge').textContent, summary: window.__summaries.at(-1), claim: [...document.querySelectorAll('#mailPanel button')].find(b => b.textContent.startsWith('領取附件'))?.disabled, hint: document.querySelector('.mail-hint')?.textContent ?? null, attachment: document.querySelector('.mail-attachments li')?.textContent})");
  await button('← 信件列表');
  await click('#mailPanel .mail-row[data-mail-id="2"]');
  await button('刪除');
  await wait(() => evaluate('window.__summaries.length === 4'));
  const afterDelete = await evaluate("({badge: document.querySelector('#mainMailBadge').textContent, summary: window.__summaries.at(-1), rows: document.querySelectorAll('#mailPanel .mail-row').length, status: document.querySelector('.mail-status')?.textContent})");
  const visibleText = await evaluate("document.querySelector('#mailPanel').innerText");
  const getsAtChecks = { ...gets };
  // 10 explicit 「重新整理」 presses: network+server time of each mail-only GET.
  for (let i = 0; i < 10; i++) {
    const before = gets['/api/auction/mail'];
    await button('重新整理');
    await wait(() => gets['/api/auction/mail'] === before + 1 && evaluate("document.querySelector('.mail-status')?.textContent !== '正在讀取信件…'"));
  }
  const refreshMs = (await evaluate("performance.getEntriesByType('resource').filter(e => e.name.endsWith('/api/auction/mail')).map(e => Math.round(e.duration * 10) / 10)")).slice(1).sort((a, b) => a - b);
  const longTasks = await evaluate('window.__long');
  if (arg('screenshot')) writeFileSync(arg('screenshot'), Buffer.from((await call('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  socket.close();
  const checks = {
    badgeBeforeUnread: badgeBefore === '●',
    rowsNewestFirst: JSON.stringify(titles) === JSON.stringify(['購買成功', '哈囉', '寄售成交']),
    readerSystemText: reader.title === '寄售成交' && /紅色藥水|道具 #501/.test(reader.body),
    readOneKeepsBadge: afterRead1.badge === '●' && afterRead1.summary.unread === 1 && afterRead1.summary.count === 3,
    readLastClearsBadge: afterRead3.badge === '' && afterRead3.summary.unread === 0,
    claimEnabledAtWorldTree: afterRead3.claim === false && afterRead3.hint === null,
    deleteUpdatesCount: afterDelete.summary.count === 2 && afterDelete.rows === 2 && afterDelete.status === '信件已刪除',
    oneMailGetNoSnapshotNoSummary: getsAtChecks['/api/auction/mail'] === 1 && !getsAtChecks['/api/auction/snapshot'] && !getsAtChecks['/api/auction/mail/summary'],
    noEnglishCodesOnScreen: !/[A-Z]{3,}_[A-Z_]+|@auction\./.test(visibleText),
    noPageErrors: errors.length === 0,
  };
  const pick = (p) => refreshMs[Math.min(refreshMs.length - 1, Math.ceil(refreshMs.length * p) - 1)];
  result = { pass: Object.values(checks).every(Boolean), checks, openMs, refreshGetMs: { n: refreshMs.length, p50: pick(0.5), p95: pick(0.95) }, longTasks, gets: getsAtChecks, afterRead1, afterRead3, afterDelete, titles, errors };
} finally {
  chrome.kill();
  await new Promise((r) => chrome.once('exit', r).once('error', r));
  server.close();
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
const text = JSON.stringify(result, null, 2);
if (arg('out')) writeFileSync(arg('out'), text + '\n');
console.log(text);
process.exit(result?.pass ? 0 : 1);
