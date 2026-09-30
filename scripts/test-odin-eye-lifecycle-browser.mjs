// Actual Chromium component lifecycle; offline routes only, no gameplay backend.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(path.resolve(process.env.PLAYWRIGHT_MODULE)).href : 'playwright');
const out = path.resolve(process.env.ODIN_BROWSER_EVIDENCE || '.local/odin-lifecycle-browser');
fs.mkdirSync(out,{recursive:true});
const app = fs.readFileSync('ops/ro-stack/dashboard/app.js','utf8');
const renderers=app.slice(app.indexOf('function renderEventDelta('),app.indexOf('function renderGameplayLogDelta('));
const block=app.slice(app.indexOf('// ---- 奧丁之眼 (rift viewer)'),app.indexOf('// 奧丁之眼 mounts once'));
const bootstrap=`
var nativeCombatEventId='0',nativeCombatEventIds=new Set(),eventLines=[],damageAccumulation=new Map(),lastState=null,lastEventAt=0;
var sounds=[],presentations=[];
function $(s){return document.querySelector(s)}
function shouldRenderPlayerLog(){return true}
function eventNode(line){const row=document.createElement('div');row.textContent=line;return row}
function playInterfaceEventSound(line){sounds.push(line)}
function presentCombatEvent(row,line){presentations.push(line)}
${renderers}\n${block}\nensureOdinEye();
window.testEye=odinEye; window.queueSize=()=>odinEyeLogQueue.size;
window.fact=n=>({cursor:String(n),eventId:'123e4567-e89b-42d3-a456-426614174000:'+n,id:'combat:123e4567-e89b-42d3-a456-426614174000:'+n,at:'2026-09-30T00:00:00Z',line:'You attack Monster 波利 (1) (Dmg: 5)'});
`;
let browser;const report={result:'FAIL',evidenceScope:'ISOLATED_COMPONENT_BROWSER',nativeGameplay:'NOT_RUN',firstBrokenLayer:'BROWSER',devices:[]};
try {
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
    const context=await browser.newContext({viewport});context.setDefaultTimeout(10000);const page=await context.newPage(),errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const u=new URL(route.request().url());requests.push(u.pathname);
      if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="hunt"><div class="combat-window" style="position:relative;width:360px;height:360px"></div></div><div id="log"></div><div id="damageFloatLayer"></div><span id="logLatency"></span>'});
      if(u.pathname.endsWith('.json'))return route.fulfill({contentType:'application/json',body:'{}'});
      return route.fulfill({status:404,body:''});
    });
    await page.goto('http://odin.test/');
    for(const file of ['rift-core.js','rift-sources.js','rift-viewer.js'])await page.addScriptTag({content:fs.readFileSync('ops/ro-stack/dashboard/rift-viewer/'+file,'utf8')});
    await page.addStyleTag({content:fs.readFileSync('ops/ro-stack/dashboard/rift-viewer/rift-viewer.css','utf8')});
    await page.addScriptTag({content:bootstrap});
    const eye=page.getByRole('button',{name:'奧丁之眼',exact:true});
    await eye.focus();await eye.press('Enter');
    assert.equal(await page.evaluate(()=>testEye.isOpen()),true);
    await page.evaluate(()=>{renderNativeCombatDelta([fact(1),fact(1)]);renderNativeCombatDelta([fact(1),fact(2)]);});
    assert.equal(await page.locator('#log > div').count(),0);
    await page.waitForFunction(()=>document.querySelector('#log').childElementCount===2);
    assert.equal(await page.evaluate(()=>sounds.length),2);
    await page.evaluate(()=>{renderNativeCombatDelta([fact(3)]);renderNativeCombatDelta([],true);});
    await page.waitForTimeout(950);assert.equal(await page.locator('#log > div').count(),0);
    assert.equal(await page.evaluate(()=>queueSize()),0);
    await page.evaluate(()=>renderNativeCombatDelta([fact(1)]));
    await page.getByRole('button',{name:'闔上奧丁之眼',exact:true}).click();
    await page.evaluate(()=>renderNativeCombatDelta([fact(2)]));
    assert.equal(await page.locator('#log > div').count(),2);
    assert.equal(await page.evaluate(()=>queueSize()),0);
    await page.waitForTimeout(950);assert.equal(await page.locator('#log > div').count(),2);
    await page.evaluate(()=>{testEye.open();renderNativeCombatDelta([fact(3)]);window.dispatchEvent(new Event('pagehide'));});
    assert.equal(await page.evaluate(()=>queueSize()),0);assert.equal(await page.locator('#log > div').count(),3);
    assert.equal(await page.evaluate(()=>testEye.isOpen()),false);
    const themes=await page.evaluate(()=>Object.keys(testEye.themes()).map(k=>testEye.setTheme(k)));
    assert.deepEqual(themes,['a','b','c']);
    await page.evaluate(()=>{testEye.open();testEye.reset();renderNativeCombatDelta([fact(4)]);testEye.destroy();});
    assert.equal(await page.evaluate(()=>queueSize()),0);assert.equal(await page.locator('#log > div').count(),4);
    await page.waitForTimeout(450);assert.deepEqual(errors,[]);
    assert.equal(requests.some(p=>p.startsWith('/api/')),false);
    report.devices.push({viewport,result:'PASS',checks:8,errors,requests});await context.close();
  }
  report.result='PASS';report.firstBrokenLayer=null;
}catch(e){report.error=e.stack;process.exitCode=1;}finally{
  await browser?.close();fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
}
