// Manual isolated visual acceptance; not an automatic test-suite entry.
// Real committed app/index + official HTML generator + producer RAP1 + actual static handler.
// Native effective look is FIXTURE authority, not an end-to-end Native projection claim.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
import {createFixture} from './world-tree-browser-fixture.mjs';
import {buildDashboardAssetVersions} from './gen-dashboard-asset-versions.mjs';
import {getRoAssetPublicSnapshot} from '../ops/ro-stack/ro-asset-resolver.mjs';
import {serveAppearanceStatic} from '../ops/ro-stack/dashboard/appearance-static.mjs';

const {values} = parseArgs({options:{sample:{type:'string'},output:{type:'string'},'baseline-ref':{type:'string'},'keep-private':{type:'boolean',default:false}}});
assert(values.sample && values.output,'--sample producer output and --output evidence directory required');
const repo = path.resolve(import.meta.dirname,'..'), sample = path.resolve(values.sample), output = path.resolve(values.output);
for (const p of [sample,output]) assert(!/ghost-island-production/i.test(p) && !p.startsWith(repo + path.sep));
assert(os.freemem() >= 4 * 2**30,'At least 4GiB free RAM required');
const report = JSON.parse(fs.readFileSync(path.join(sample,'build-report.json')));
assert(report.pass && report.deterministic && report.missing.length === 0);
const rootUrl = '/ro/client/appearance/' + report.rootRel;
const temporary = path.join(sample,'browser-fixture'), publicRoot = path.join(temporary,'public');
assert(!fs.existsSync(temporary),'Use a new fixture directory; never overwrite another run');
fs.mkdirSync(output,{recursive:true}); fs.mkdirSync(temporary,{recursive:true});
const sourceFiles = ['ops/ro-stack/dashboard/app.js','ops/ro-stack/dashboard/index.html','ops/ro-stack/dashboard/appearance-paperdoll.mjs'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const head = execFileSync('git',['-C',repo,'rev-parse','HEAD'],{encoding:'utf8',timeout:30000}).trim();
const sourceHashes = Object.fromEntries(sourceFiles.map(file => {
  const bytes = fs.readFileSync(path.join(repo,file));
  const committed = execFileSync('git',['-C',repo,'show',`${head}:${file}`],{timeout:30000,maxBuffer:4*2**20});
  assert(bytes.equals(committed),`Acceptance requires committed ${file}`);
  return [file,sha(bytes)];
}));
const look = {job:0,hair:2,weapon:0,shield:0,headBottom:0,headTop:0,headMid:1658,hairColor:0,clothesColor:0,robe:0,sex:1,body:0};
const snapshots = [], requests = [], pageErrors = [], consoleErrors = [], checks = [];
let browser, fixture, pass = false, streamSeq = 0, baseState;
const streams = new Set();
const started = performance.now();
const record = {layer:'ISOLATED_REAL_APP_BROWSER',head,sourceHashes,rootUrl,producer:{assets:report.assets,bytes:report.bytes,files:report.files,goldenDirections:report.goldenDirections,goldenFrames:report.goldenFrames,oracleSha256:report.oracleSha256},
  authority:'FIXTURE effective named character.look only; Native tuple projection NOT VERIFIED',look:{...look},productionTouched:false,
  timing:'Natural app RAF continuous sampling via in-page MutationObserver (exact canvas pixels per head-phase change), no fake clock during capture; official page.clock installed only afterwards for the static-head comparison. No direct controller/renderer calls; no sleep.',
  snapshots,requests,pageErrors,consoleErrors,checks};
function fullFrame() {
  const state = structuredClone(baseState); state.character.look = {...look};
  return {seq:++streamSeq,epoch:'appearance-fixture',cid:9,state,f:{job:0,map:fixture.state.map,rev:fixture.state.rev,own:'SERVER_AGENT',resident:true}};
}
function pushLook(next) {
  Object.assign(look,next); fixture.state.rev++;
  const text = `event: full\ndata: ${JSON.stringify(fullFrame())}\n\n`;
  for (const stream of streams) stream.write(text);
}
try {
  fs.cpSync(path.join(sample,'store-a'),path.join(publicRoot,'ro/client/appearance'),{recursive:true});
  const generated = path.join(temporary,'candidate');
  let overlayRoot;
  if(values['baseline-ref']) {
    overlayRoot=path.join(temporary,'baseline');
    for(const file of sourceFiles.slice(0,2)) {
      const bytes=execFileSync('git',['-C',repo,'show',`${values['baseline-ref']}:${file}`],{timeout:30000,maxBuffer:4*2**20});
      fs.mkdirSync(path.dirname(path.join(overlayRoot,file)),{recursive:true});fs.writeFileSync(path.join(overlayRoot,file),bytes);
    }
    record.baselineRef=values['baseline-ref'];
  }
  buildDashboardAssetVersions({repoRoot:repo,outputDir:generated,overlayRoot,appearanceRootUrl:rootUrl});
  const index = fs.readFileSync(path.join(generated,'ops/ro-stack/dashboard/index.html'),'utf8');
  const registry = fs.readFileSync(path.join(repo,'ops/ro-stack/dashboard/world-tree/registry.generated.mjs'),'utf8');
  fixture = createFixture({realPage:{index,registry},publicRoot});
  const original = fixture.server.listeners('request'); fixture.server.removeAllListeners('request');
  const assets = getRoAssetPublicSnapshot();
  assert(assets.indexes.equipment.some(row => row.itemId === 31301 && row.viewId === 1658));
  record.staticHead = assets.indexes.equipment.find(row => row.viewId === 2 && row.equipSlot === 'headTop');
  assert(record.staticHead,'Ordinary static head view2 must have indexed authority');
  fixture.server.on('request',async (req,res) => {
    const pathname = new URL(req.url,'http://fixture.invalid').pathname;
    if(overlayRoot && pathname==='/app.js') {res.writeHead(200,{'content-type':'text/javascript'});res.end(fs.readFileSync(path.join(overlayRoot,'ops/ro-stack/dashboard/app.js')));return;}
    if (pathname.startsWith('/ro/client/appearance/')) {
      requests.push({path:pathname,phase:'appearance',atMs:performance.now()-started});
      const served = await serveAppearanceStatic(pathname,publicRoot,res,req,{});
      if (!served) {res.writeHead(404);res.end();} return;
    }
    if (pathname === '/api/ro-assets') {res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(assets));return;}
    if (pathname === '/api/state-stream') {
      assert(baseState,'Seed from the original fixture state before browser navigation');
      res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'});
      streams.add(res); res.write(`event: full\ndata: ${JSON.stringify(fullFrame())}\n\n`);
      req.on('close',()=>streams.delete(res)); return;
    }
    if (pathname === '/api/state' || pathname === '/api/session') {
      const end = res.end.bind(res);
      res.end = (bytes,...args) => {
        const body = JSON.parse(String(bytes));
        if (body.character) body.character.look = {...look};
        if (pathname === '/api/state') baseState = structuredClone(body);
        return end(JSON.stringify(body),...args);
      };
    }
    for (const handler of original) handler(req,res);
  });
  await new Promise(resolve => fixture.server.listen(0,'127.0.0.1',resolve));
  const origin = `http://127.0.0.1:${fixture.server.address().port}`;
  await fetch(origin + '/api/state');
  browser = await chromium.launch({channel:'msedge',headless:true,args:['--js-flags=--max-old-space-size=2048']});
  for (const deterministic of values['baseline-ref'] ? [true] : [false]) {
    const context = await browser.newContext({viewport:{width:1440,height:1000}});
    const page = await context.newPage(); page.setDefaultTimeout(30000);
    page.on('pageerror',e=>pageErrors.push(e.stack));
    page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());});
    // Official Playwright clock replaces the failed custom timestamp injection.
    if (deterministic) await page.clock.install({time:new Date('2026-10-29T00:00:00Z')});
    await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.locator('#selectEnter').click();
    await page.locator('#game:not(.hidden)').waitFor();
    const tab = page.locator('#game .tabs > button[data-tab="equipment"]');
    if (!await tab.isVisible()) await page.locator('.nav-more-button').click();
    await tab.click();
    if(values['baseline-ref']) {
      await page.locator('#paperdollStage').waitFor({state:'visible'});
      const baseline=[];
      await page.clock.pauseAt(await page.evaluate(()=>Date.now()+1000));
      for(const tick of [0,100,200,300,400,500,600,700,800]) {
        if(tick) await page.clock.runFor(100);
        const file=`baseline-${tick}ms.png`;
        const pixels=await page.locator('#paperdollStage').screenshot({path:path.join(output,file)});
        baseline.push({tick,file,hash:sha(pixels)});
      }
      record.baseline=baseline;
      await page.screenshot({path:path.join(output,'baseline-real-app.png'),fullPage:true});
      record.behavioralRed={reason:'REAL_1658_IDLE_HEAD_DOES_NOT_ADVANCE',uniqueStagePixels:new Set(baseline.map(row=>row.hash)).size,rapObjectsFetched:requests.filter(row=>row.path.endsWith('.rap')).length};
      assert.equal(record.behavioralRed.uniqueStagePixels,1,'Baseline should reproduce static/missing1658');
      assert.equal(record.behavioralRed.rapObjectsFetched,0);
      await context.close();
      throw Error('BEHAVIORAL_RED: named character.look.headMid=1658 remains visually invariant at 0..800ms; real1658 RAP1 is not consumed');
    }
    await page.waitForFunction(() => {
      const text = document.querySelector('#paperdollAppearance')?.dataset.appearanceFrames;
      return text && JSON.parse(text).headMid >= 0 && JSON.parse(text).body === 0;
    });
    assert(await page.locator('#paperdollAppearance').isVisible());
    assert.equal(await page.locator('#paperdollSprite').isVisible(),false,'No legacy PNG substitute');
    if (!deterministic) {
      const seen = await page.evaluate(() => new Promise(resolve => {
        const canvas = document.querySelector('#paperdollAppearance'), seen = new Set();
        const sample = () => {seen.add(JSON.parse(canvas.dataset.appearanceFrames).headMid);if(seen.size>=3){observer.disconnect();resolve([...seen]);}};
        const observer = new MutationObserver(sample);observer.observe(canvas,{attributes:true,attributeFilter:['data-appearance-frames']});sample();
      }));
      checks.push({check:'natural app RAF advances real 1658 head while idle',headFrames:seen});
      await page.screenshot({path:path.join(output,'natural-real-app.png'),fullPage:true});
      // The official clock is installed only after natural sampling: installing it rebases
      // performance.now and makes the head phase jump (observed 3->0), which is a runner artifact.
    }
    const readFrames = () => page.locator('#paperdollAppearance').evaluate(canvas => ({frames:JSON.parse(canvas.dataset.appearanceFrames),pixelShaInput:canvas.toDataURL(),width:canvas.width,height:canvas.height}));
    // Natural rAF continuous sampling (no fake clock): the observer records every distinct
    // head phase change with the exact canvas pixels at that moment. Assert adjacent changes
    // advance exactly +1 (mod animCount), body/hair stay 0, until all phases were seen (>=9).
    const animCount=8;
    const run=await page.evaluate(count=>new Promise((resolve,reject)=>{
      const canvas=document.querySelector('#paperdollAppearance'),rows=[];let last=null;
      const t0=performance.now();
      const sample=()=>{
        const f=JSON.parse(canvas.dataset.appearanceFrames);
        if(f.headMid!==last){last=f.headMid;rows.push({frames:f,t:performance.now()-t0,url:canvas.toDataURL(),width:canvas.width,height:canvas.height});}
        if(rows.length>=9&&new Set(rows.map(r=>r.frames.headMid)).size>=count){obs.disconnect();clearTimeout(to);resolve(rows);}
      };
      const obs=new MutationObserver(sample);obs.observe(canvas,{attributes:true,attributeFilter:['data-appearance-frames']});
      const to=setTimeout(()=>{obs.disconnect();reject(new Error('timeout: rows='+JSON.stringify(rows.map(r=>r.frames.headMid))));},20000);
      sample();
    }),animCount);
    const seenPhases=new Set();
    run.forEach((row,i)=>{
      const cur=row.frames.headMid;
      assert(Number.isInteger(cur)&&cur>=0&&cur<animCount);
      if(i) assert.equal((cur-run[i-1].frames.headMid+animCount)%animCount,1,`head advances exactly one phase: ${run[i-1].frames.headMid}->${cur}`);
      assert.equal(row.frames.body,0);assert.equal(row.frames.hair,0);
      seenPhases.add(cur);
      const n=String(i+1).padStart(2,'0');
      const file=`blink-${n}-phase${cur}.png`;
      fs.writeFileSync(path.join(output,file),Buffer.from(row.url.split(',')[1],'base64'));
      snapshots.push({file,tMs:Math.round(row.t),frames:row.frames,canvasHash:sha(row.url),width:row.width,height:row.height});
    });
    await page.screenshot({path:path.join(output,'blink-real-app-fullpage.png'),fullPage:true});
    assert.equal(seenPhases.size,animCount,'every authored head phase (incl. closed-eye) appeared');
    assert(snapshots.length>=9);
    const byFrame=new Map();
    for(const s of snapshots){if(byFrame.has(s.frames.headMid))assert.equal(s.canvasHash,byFrame.get(s.frames.headMid),'same phase renders same pixels');byFrame.set(s.frames.headMid,s.canvasHash);}
    assert(new Set(snapshots.map(s=>s.canvasHash)).size>1,'Authored visual pixels must change');
    checks.push({check:'interval captures (>=9) monotone-advance through all eight authored phases; body/hair held0; same phase same pixels',result:'PASS'});
    await page.clock.install();
    pushLook({headMid:0,headTop:2});
    await page.waitForFunction(() => {const f=JSON.parse(document.querySelector('#paperdollAppearance').dataset.appearanceFrames);return f.headTop===0 && !('headMid'in f);});
    await page.clock.pauseAt(await page.evaluate(()=>Date.now()+1000));
    const staticHashes=[];
    for (const tick of [1000,1100,1300]) {
      await page.clock.runFor(tick===1300?200:100);
      const data=await readFrames(); assert.equal(data.frames.headTop,0); assert.equal(data.frames.body,0);staticHashes.push(sha(data.pixelShaInput));
    }
    assert.equal(new Set(staticHashes).size,1);
    await page.screenshot({path:path.join(output,'static-head-real-app.png'),fullPage:true});
    await page.locator('#paperdollStage').screenshot({path:path.join(output,'static-head-paperdoll.png')});
    checks.push({check:'ordinary indexed static head2 via named look push; frame0 and pixels invariant',itemId:record.staticHead.itemId,hashes:staticHashes});
    const before=requests.length;
    await page.clock.resume();
    const farm = page.locator('#game .tabs > button[data-tab="farm"]');
    if(await farm.count()) {await farm.click();await page.locator('#paperdollAppearance').waitFor({state:'hidden'});}
    checks.push({check:'fixture owns only appearance HTTP and named state; no Native or DB touched',appearanceRequests:before});
    await context.close();
  }
  assert.deepEqual(pageErrors,[],'Actual app browser exceptions');
  assert(requests.some(r=>r.path.endsWith('.rap')),'Real RAP1 fetched');
  pass=true;
} finally {
  await browser?.close();
  for (const stream of streams) stream.end();
  if(fixture?.server.listening) await new Promise(resolve=>fixture.server.close(resolve));
  if(!values['keep-private']) fs.rmSync(temporary,{recursive:true,force:true});
  Object.assign(record,{result:pass?'PASS':'FAIL',elapsedMs:performance.now()-started,temporaryCleanup:!fs.existsSync(temporary)});
  fs.writeFileSync(path.join(output,'browser-acceptance.json'),JSON.stringify(record,null,2)+'\n');
}
console.log(`APPEARANCE_REAL_APP_BROWSER PASS captures=${snapshots.length} head=${head}`);
