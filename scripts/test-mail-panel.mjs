// G8L-112: the main-screen 郵件 tab is a standalone, mail-only panel.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const root = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = f => fs.readFileSync(new URL(f, root), 'utf8');
const contract = 'data:text/javascript;base64,' + Buffer.from(read('auction-contract.mjs')).toString('base64');
const client = 'data:text/javascript;base64,' + Buffer.from(read('auction-client.mjs').replace("'./auction-contract.mjs'", JSON.stringify(contract))).toString('base64');
const panelSrc = read('mail-panel.mjs');
const {mailListModel, claimBlock, attachmentLabel, mailMessage} =
  await import('data:text/javascript;base64,' + Buffer.from(panelSrc.replace("'./auction-client.mjs'", JSON.stringify(client))).toString('base64'));
const state = {items:{'501':{zh:'紅色藥水'}}, mails:[
  {id:1, kind:'PLAYER', from:'阿修羅', title:'哈囉', body:'週末見', read:true, star:false, at:1700000000, attachments:[]},
  {id:2, kind:'SYSTEM', from:'系統', title:'購買成功', body:'…', read:false, star:true, at:1700000500,
   attachments:[{id:9, kind:'ITEM', item:'501', amount:3, state:'UNCLAIMED'}, {id:10, kind:'ZENY', zeny:1200, state:'CLAIMED'}]},
]};
test('list model: newest first, unread count, pending attachments, delete guard', () => {
  const m = mailListModel(state);
  assert.deepEqual(m.mails.map(x => x.id), [2, 1]); assert.equal(m.unread, 1); assert.equal(m.total, 2);
  assert.equal(m.mails[0].pending.length, 1); assert.equal(m.mails[0].canDelete, false); assert.equal(m.mails[1].canDelete, true);
  assert.deepEqual(m.mails[0].attachments.map(a => a.label), ['紅色藥水 × 3', '1,200 Zeny']);
});
test('claim needs consistent data and the World Tree', () => {
  const p = [{id:9}];
  assert.equal(claimBlock({consistent:false, map:'g8l_hub'}, p), 'AUCTION_READ_MODEL_STALE');
  assert.equal(claimBlock({consistent:true, map:'prt_fild08'}, p), 'AUCTION_WORLD_TREE_REQUIRED');
  assert.equal(claimBlock({consistent:true, map:'g8l_hub'}, p), null);
  assert.equal(claimBlock({consistent:true, map:'g8l_hub'}, Array(21).fill({})), 'MAIL_ATTACHMENT_LIMIT');
  assert.match(mailMessage('AUCTION_WORLD_TREE_REQUIRED'), /世界樹/);
  assert.equal(attachmentLabel({kind:'ITEM', item:'7', amount:1, refine:4}, {}), '+4 道具 #7');
});
test('mail panel contains no auction feature and never opens the auction page', () => {
  const ui = panelSrc.replace(/^\/\/.*$/gm, '').replace(/MAIL_MESSAGES = Object\.freeze\(\{[\s\S]*?\}\);/, '');
  for (const word of ['拍賣', '寄售', '收購', '上架', '下架', 'market', 'listing', 'order', 'auction-v1', 'location.assign', 'openAuction'])
    assert.ok(!ui.includes(word), 'mail panel mentions ' + word);
  assert.match(panelSrc, /client\.write\('mail\/meta'/); assert.match(panelSrc, /client\.sendText\(/);
  assert.match(panelSrc, /service_mail_claim/);
});
test('Mail tab is not bound to the auction page any more', () => {
  const shell = read('auction-shell.mjs'), html = read('index.html');
  assert.ok(!/\[data-tab="mail"\][^\n]*openAuction/.test(shell)); assert.ok(!shell.includes('#mailOpen'));
  assert.ok(!html.includes('id="mailOpen"'));
  assert.match(html, /<section id="mail" class="panel">[\s\S]*?<div id="mailPanel" class="mail-panel"/);
  assert.match(html, /src="\/mail-panel\.mjs\?v=g112-mail-v1"/); assert.match(html, /href="\/mail-panel\.css\?v=g112-mail-v1"/);
});
