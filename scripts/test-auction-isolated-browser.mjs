// Actual shared UI, isolated fixture HTTP and a disposable browser only.
// No Dashboard/Native server, DB or Production process is started or contacted.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { auctionFixture, fixtureCommand } from './lib/auction-test-fixture.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.G8L_PLAYWRIGHT || 'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const web = path.resolve('ops/ro-stack/dashboard');
const source = readFileSync(path.resolve('ops/ro-stack/dashboard.mjs'),'utf8');
const csp = source.match(/'content-security-policy':\s*"([^"]+)"/)[1];
const files = new Map(['auction-client.mjs','auction-contract.mjs','poc/auction-v1/live.html','poc/auction-v1/live-bootstrap.mjs','poc/auction-v1/app.js','poc/auction-v1/styles.css'].map((name)=>['/'+name,path.join(web,name)]));
const browser = await chromium.launch({ channel: 'msedge', headless: true });
let controls = 0;
try {
  for (const viewport of [{width:1280,height:720},{width:390,height:844}]) {
    const context = await browser.newContext({ viewport });
    try {
      const page = await context.newPage(), errors = [], posts = [], audioWrites = [], textPosts = []; let raw = auctionFixture(), command;
      raw.capabilities.textMail = true;
      page.on('pageerror',(e)=>errors.push(e.message));
      page.on('console',(m)=>{ if(m.type()==='error' && /Content Security Policy|violates.*directive/.test(m.text())) errors.push(m.text()); });
      await context.route('**/*',async(route)=>{
        const req=route.request(),url=new URL(req.url());
        const json=(value,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(value)});
        if(url.pathname==='/api/auction/snapshot') return json(raw);
        if(url.pathname==='/api/preferences') { if(req.method()==='POST') audioWrites.push(req.postDataJSON()); return json({preferences:{musicEnabled:true,musicVolume:20}}); }
        if(url.pathname.startsWith('/api/auction/assets/')) return json({error:'FIXTURE_NO_MEDIA'},404);
        if(url.pathname.endsWith('/ownership/commands')&&req.method()==='POST') {
          const body=req.postDataJSON();posts.push(body);command=fixtureCommand(body,raw);return json({command},202);
        }
        if(url.pathname.includes('/ownership/commands/')) return json({command});
        if(url.pathname==='/api/auction/watch') {
          const b=req.postDataJSON(); raw.watches=raw.watches.filter((w)=>!(w.kind===b.kind&&w.id===String(b.id)));
          if(b.enabled)raw.watches.push({kind:b.kind,id:String(b.id)});
          raw.watchListings=raw.watches.filter((w)=>w.kind==='market').map(()=>raw.market[0]);
          raw.watchOrders=raw.watches.filter((w)=>w.kind==='orders').map(()=>raw.orders[0]);
          return json({confirmed:true});
        }
        if(url.pathname==='/api/auction/mail/meta')return json({confirmed:true});
        if(url.pathname==='/api/auction/mail/text') {
          const body=req.postDataJSON();textPosts.push(body);
          if(textPosts.length===1)return route.abort('failed');
          return json({confirmed:true,requestId:body.requestId,recipients:1,cleanupPending:true});
        }
        if(files.has(url.pathname))return route.fulfill({status:200,headers:{'content-security-policy':csp,'x-frame-options':'DENY'},contentType:url.pathname.endsWith('.html')?'text/html':url.pathname.endsWith('.css')?'text/css':'text/javascript',body:readFileSync(files.get(url.pathname))});
        return route.fulfill({status:404,body:''});
      });
      await page.goto('http://127.0.0.1:8796/poc/auction-v1/live.html?day=4');
      await page.locator('#list .row').waitFor();
      await page.locator('#audioBtn').click();
      await page.locator('#volume').fill('60'); await page.waitForTimeout(300);
      assert.equal(audioWrites.at(-1)?.musicVolume,60); controls++;
      await page.locator('#audioBtn').click();
      assert.ok(await page.locator('#list').textContent().then((v)=>v.includes('海葵')));controls++;
      await page.locator('#kinds [data-kind="weapon"]').click();
      await page.locator('#refineMin').selectOption('7');
      await page.locator('#slotCount').selectOption('4');controls+=3;
      // Let the debounced query finish before opening a sheet.
      await page.waitForTimeout(450);
      await page.locator('#list .row').click();await page.locator('#buyGo').click();
      await page.locator('#sheetTitle').filter({hasText:'交易已確認'}).waitFor();
      assert.equal(posts.at(-1).action,'service_auction_buy');controls++;
      await page.locator('#sheetClose').click();
      await page.locator('#tabs [data-tab="sell"]').click();
      await page.locator('[data-idx="0"]').click();await page.locator('#unit').fill('100');await page.locator('#listGo').click();
      await page.locator('#sheetTitle').filter({hasText:'交易已確認'}).waitFor();
      assert.equal(posts.at(-1).itemIdentity.uniqueId,'18446744073709551615');controls++;
      await page.locator('#sheetClose').click();
      await page.locator('[data-cancel="3"]').click();await page.locator('#cancelGo').click();
      await page.locator('#sheetTitle').filter({hasText:'交易已確認'}).waitFor();assert.equal(posts.at(-1).action,'auction_cancel');controls++;
      await page.locator('#sheetClose').click();
      await page.locator('#tabs [data-tab="orders"]').click();
      await page.locator('[data-order="2"]').click();await page.locator('#fillGo').click();
      await page.locator('#sheetTitle').filter({hasText:'交易已確認'}).waitFor();assert.equal(posts.at(-1).quantity,1);controls++;
      await page.locator('#sheetClose').click();await page.locator('#oview [data-v="mine"]').click();
      await page.locator('#newOrder').click();await page.locator('#ou').fill('100');await page.locator('#orderGo').click();
      await page.locator('#sheetTitle').filter({hasText:'交易已確認'}).waitFor();assert.equal(posts.at(-1).expectedDebit,5103);controls++;
      await page.locator('#sheetClose').click();await page.locator('[data-ocancel="4"]').click();await page.locator('#ocGo').click();
      await page.locator('#sheetTitle').filter({hasText:'交易已確認'}).waitFor();assert.equal(posts.at(-1).action,'auction_order_cancel');controls++;
      await page.locator('#sheetClose').click();await page.locator('#tabs [data-tab="mail"]').click();
      assert.equal(await page.locator('.mail-row .name img').count(),0);controls++;
      await page.locator('#claimAll').click();await page.locator('#sheetTitle').filter({hasText:'交易已確認'}).waitFor();
      assert.equal(posts.at(-1).action,'service_mail_claim');assert.equal(posts.at(-1).attachments.length,1);controls++;
      await page.locator('#sheetClose').click();await page.locator('#compose').click();
      await page.locator('#to').fill('recipient');await page.locator('#title').fill('hello');await page.locator('#body').fill('plain text');
      await page.locator('#send').click();
      await page.waitForFunction(()=>!document.querySelector('#send').disabled);
      assert.equal(textPosts.length,1);controls++;
      await page.locator('#sheetClose').click();await page.locator('#compose').click();
      assert.equal(await page.locator('#title').inputValue(),'hello');
      assert.ok(await page.locator('#title').evaluate(e=>e.readOnly));controls++;
      await page.locator('#send').click();await page.locator('#sheet').waitFor({state:'hidden'});
      assert.deepEqual(textPosts[0],textPosts[1]);
      assert.match(await page.locator('#toast').textContent(),/已寄達.*待完成/);controls++;
      const bounds=await page.locator('#auction').boundingBox();
      assert.ok(bounds.x>=-1&&bounds.x+bounds.width<=viewport.width+1);controls++;
      await page.locator('#minBtn').click();assert.ok(await page.locator('#restoreBtn').isVisible());await page.locator('#restoreBtn').click();controls++;
      assert.deepEqual(errors,[]);
      console.log(`ISOLATED_BROWSER_PASS ${viewport.width}x${viewport.height} commands=${posts.length}`);
    } finally { await context.close(); }
  }
  console.log(`AUCTION_BROWSER_CONTROLS_PASS checks=${controls}; transport=FIXTURE; media=NOT_MEASURED; live=NOT_RUN`);
} finally { await browser.close(); }
