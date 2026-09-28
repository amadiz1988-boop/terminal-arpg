// Synthetic presentation fixture. No DB, Native process or Production access.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { snapshot, syntheticTransfer } from './kafra-test-data.mjs';
const root = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const index = await readFile(new URL('index.html', root), 'utf8');
const panel = index.match(/      <section id="kafra"[\s\S]*?<\/section>/)[0];
let view = snapshot(), mode = 'CONFIRMED', posts = 0, commands = new Map();
const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
const page = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kafra synthetic presentation</title>
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/ro-ui-kit.css"><link rel="stylesheet" href="/ro-floor-theme.css"><link rel="stylesheet" href="/kafra-ui.css">
<main id="game" class="desktop"><p>隔離呈現測試</p><nav class="tabs"><button data-tab="kafra">倉庫</button></nav>${panel}
<script>document.querySelector('[data-tab="kafra"]').addEventListener('click',()=>document.querySelector('#kafra').classList.add('active'));</script>
<script type="module" src="/kafra-ui.mjs"></script></main></html>`;
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost'), path = url.pathname;
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(page); return; }
    if (['/styles.css','/ro-ui-kit.css','/ro-floor-theme.css','/kafra-ui.css','/kafra-ui.mjs','/kafra-contract.mjs'].includes(path)) {
      res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' });
      res.end(await readFile(new URL(path.slice(1), root))); return;
    }
    if (path === '/test/reset') {
      view = snapshot(); mode = url.searchParams.get('mode') || 'CONFIRMED'; posts = 0; commands = new Map();
      if (mode === 'FULL') view.capacity = view.usedSlots;
      json(res, 200, { mode }); return;
    }
    if (path === '/metrics') { json(res, 200, { posts, view, intents: [...commands.values()].map(c => c.intent),
      staleReadsRemaining: [...commands.values()].at(-1)?.staleReadsRemaining ?? 0 }); return; }
    if (path === '/api/kafra') {
      const last = [...commands.values()].at(-1);
      if (mode === 'DELAYED_PROJECTION' && last?.done && last.staleReadsRemaining > 0) {
        last.staleReadsRemaining--;
        json(res, 200, { accountId: view.accountId, charId: view.charId,
          consistent: false, available: false, reason: 'KAFRA_READBACK_STALE' });
      }
      else json(res, 200, view);
      return;
    }
    if (path === '/api/ro/agents/7/ownership/commands' && req.method === 'POST') {
      let raw = ''; for await (const part of req) raw += part;
      const p = JSON.parse(raw); posts++;
      commands.set(p.commandId, { intent: p, polls: 0, done: false });
      json(res, 202, { command: { commandId: p.commandId, status: 'QUEUED' } }); return;
    }
    if (path.startsWith('/api/ro/agents/7/ownership/commands/')) {
      const id = path.split('/').pop(), c = commands.get(id);
      if (!c) { json(res, 404, { error: 'command_not_found' }); return; }
      const common = { commandId: id, action: c.intent.action }; c.polls++;
      if (c.polls < 2) { json(res, 200, { command: { ...common, status: 'QUEUED' } }); return; }
      if (['STALE_INVENTORY_GENERATION','STALE_STORAGE_GENERATION','STORAGE_FULL','INVENTORY_FULL','OVERWEIGHT'].includes(mode)) {
        json(res, 200, { command: { ...common, status: 'REJECTED', reasonCode: mode } }); return;
      }
      if (mode === 'UNCERTAIN') {
        json(res, 200, { command: { ...common, status: 'ACCEPTED', receipt: { commandId: id, accountId: 8,
          charId: 7, storId: 0, operation: c.intent.action.endsWith('deposit') ? 'DEPOSIT' : 'WITHDRAW',
          outcome: 'UNCERTAIN', reason: 'STORAGE_RESULT_UNKNOWN' } } }); return;
      }
      if (!c.done) { const result = syntheticTransfer(view, c.intent); view = result.after; c.receipt = result.receipt;
        c.staleReadsRemaining = mode === 'DELAYED_PROJECTION' ? 12 : 0; c.done = true; }
      json(res, 200, { command: { ...common, status: 'CONFIRMED', resultingRevision: c.receipt.resultingRevision, receipt: c.receipt } }); return;
    }
    json(res, 404, { error: 'not_found' });
  } catch (e) { json(res, 500, { error: e.message }); }
});
server.listen(Number(process.env.KAFRA_FIXTURE_PORT || 8926), '127.0.0.1', () => console.log('KAFRA_PRESENTATION_FIXTURE http://127.0.0.1:8926/'));
