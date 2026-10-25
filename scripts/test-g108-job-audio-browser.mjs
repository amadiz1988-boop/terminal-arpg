// Real Dashboard presentation with isolated synthetic HTTP authority. No Native/DB/Production.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {createFixture} from './world-tree-browser-fixture.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const repo=path.resolve(import.meta.dirname,'..');
const output=path.resolve(process.argv[process.argv.indexOf('--output')+1] || '');
assert.ok(process.argv.includes('--output') && !/ghost-island-production/i.test(output));
fs.mkdirSync(output,{recursive:true});
const musicDoc=JSON.parse(fs.readFileSync(path.join(repo,'docs/ro-user-map-music-g108.json'),'utf8'));
const assets=musicDoc.assets;
// The playlist the page plays is this document, the same one app.js was set from. A copied list goes stale.
const playlist = (map) => musicDoc.playlists[map];
// These tracks are private runtime assets: the bytes live in git history, not the working tree
// (web-asset-classification-v6.json CURRENT_RUNTIME_REQUIRED). A missing file used to come back as an
// empty 204, which headless Edge reports as "Unable to decode audio data".
const classified = JSON.parse(fs.readFileSync(path.join(repo,'docs/project-control/web-asset-classification-v6.json'),'utf8')).assets;
const privateBytes = (relative) => {
  const row = classified.find((file) => file.path === relative);
  assert.equal(row?.classification, 'CURRENT_RUNTIME_REQUIRED', relative);
  const bytes = execFileSync('git', ['cat-file', 'blob', row.git_blob], {cwd: repo, maxBuffer: row.size + 1024});
  assert.equal(bytes.length, row.size, relative);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), row.sha256, relative);
  return bytes;
};
// The confirmed job-change sound only plays once the paperdoll rig is ready (app.js playConfirmedJobChangeSound),
// and the rig is ready only when every body and hair sheet loaded (paperdoll-fit.js rigLoaded). Those sheets are
// private runtime assets, same as the tracks above, so they come from git rather than an empty 204.
const showcaseSheets = ['novice-male', 'swordsman-male'].flatMap(job =>
  ['stand', 'walk', 'sit', 'attack'].map(action => `public/ro/client/showcase/body/${job}-${action}.png`)).concat(
  ['front', 'back'].flatMap(side => ['stand', 'walk', 'sit', 'attack'].map(action =>
    `public/ro/client/showcase/hair/male-1-${side}-${action}.png`)));
const privateAudio = Object.fromEntries([
  ['/ro/client/bgm/12-streamside.mp3', 'public/ro/client/bgm/12-streamside.mp3'],
  ['/ro/client/bgm/08-prontera.mp3', 'public/ro/client/bgm/08-prontera.mp3'],
  ['/ro/client/sfx/official/level_up.wav', 'public/ro/client/sfx/official/level_up.wav'],
  ...showcaseSheets.map(relative => [relative.replace(/^public/, ''), relative]),
].map(([url, relative]) => [url, privateBytes(relative)]));
const userAudioSources=Object.fromEntries(assets.map(a=>{
  const bytes=fs.readFileSync(a.source);
  assert.equal(bytes.length,a.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),a.sha256);
  return [a.url,a.source];
}));
const realPage={index:fs.readFileSync(path.join(repo,'ops/ro-stack/dashboard/index.html'),'utf8'),
  registry:fs.readFileSync(path.join(repo,'ops/ro-stack/dashboard/world-tree/registry.generated.mjs'),'utf8')};
const results=[],errors=[];
let browser;
try {
  browser=await chromium.launch({headless:true,channel:process.env.WORLD_TREE_BROWSER_CHANNEL || 'msedge'});
  for(const viewport of [{width:1440,height:900},{width:390,height:844}]) {
    const fixture=createFixture({realPage,services:[],userAudioSources:{...userAudioSources,...privateAudio}});
    fixture.state.map='prt_fild08';fixture.state.delayMs=300;
    const context=await browser.newContext({viewport});const page=await context.newPage();
    page.on('pageerror',e=>errors.push(e.stack));
    page.on('response',r=>{if(r.status()>=400)errors.push({url:r.url(),status:r.status()});});
    const requested=[];
    page.on('request',r=>{if(/g108-.*mp3|12-streamside/.test(r.url()))requested.push(new URL(r.url()).pathname);});
    await page.addInitScript(()=>{
      localStorage.setItem('ro-audio',JSON.stringify({muted:false,musicEnabled:true,musicVolume:20,soundEnabled:true,soundVolume:40}));
      window.jobAudioEvents=[];
      document.addEventListener('ro-combat-sound',e=>{if(e.detail.key==='levelUp')window.jobAudioEvents.push(e.detail);});
    });
    await new Promise(resolve=>fixture.server.listen(0,'127.0.0.1',resolve));
    const origin=`http://127.0.0.1:${fixture.server.address().port}`;
    const step=name=>results.push({width:viewport.width,name,result:'PASS'});
    const enter=async()=>{await page.locator('#selectEnter').waitFor({state:'visible'});await page.locator('#selectEnter').click();await page.waitForFunction(()=>window.getServiceEntryIdentity?.()===9);};
    const openJob=async()=>{
      await page.locator('#game > nav.tabs > [data-tab="quests"]').click();
      await page.locator('.world-tree-portal [data-tab="job_change"]').click();
      await page.locator('.job-change-scene').waitFor();
    };
    const confirmJob=async()=>{
      await page.locator('.job-change-choice').first().click();await page.locator('.job-change-confirm').click();
      await page.getByRole('button',{name:'確認轉職',exact:true}).click();
    };
    // A map change reflows the nav. Under host load one immediate read can land mid-reflow and report a
    // width the layout does not keep. The assertion is unchanged: the settled page must not scroll sideways.
    const overflow=async()=>{
      await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    };
    try {
      await page.goto(origin);await enter();
      await page.waitForFunction(()=>document.querySelector('#bgm').currentSrc.endsWith('g108-one-step-closer.mp3'));
      assert.equal(requested[0],assets[0].url);await page.waitForFunction(()=>document.querySelector('#bgm').currentTime>0);
      const first=await page.locator('#bgm').evaluate(a=>({src:a.currentSrc,time:a.currentTime}));
      await page.waitForTimeout(1500);
      assert.equal(await page.locator('#bgm').evaluate(a=>a.currentSrc),first.src);
      assert.ok(await page.locator('#bgm').evaluate(a=>a.currentTime)>first.time);
      step('South Gate first playable track is supplied OneStep; no default12 blip; poll preserves progress');
      const decoded=await page.evaluate(async urls=>{
        const audio=new AudioContext();try {
          const rows=[];
          for(const url of urls){
            const response=await fetch(url);
            if(!response.ok)throw Error(`Required audio HTTP ${response.status}: ${url}`);
            const bytes=await response.arrayBuffer();
            const hash=await crypto.subtle.digest('SHA-256',bytes);
            const sha256=Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
            const b=await audio.decodeAudioData(bytes);
            rows.push({url,sha256,duration:b.duration,channels:b.numberOfChannels,sampleRate:b.sampleRate});
          }
          return rows;
        } finally {await audio.close();}
      },[...assets.map(a=>a.url),'/ro/client/sfx/official/level_up.wav','/ro/client/bgm/12-streamside.mp3','/ro/client/bgm/08-prontera.mp3']);
      for(const row of decoded){
        assert.ok(row.duration>0 && row.channels>0);
        const expected=assets.find(asset=>asset.url===row.url)?.sha256 ?? createHash('sha256').update(privateAudio[row.url]).digest('hex');
        assert.equal(row.sha256,expected,row.url);
        assert.ok(!fixture.metrics.missingAssets.includes(row.url),row.url);
      }
      results.push({width:viewport.width,name:'Exact two MP3 and original levelUp WAV decode',result:'PASS',decoded});
      for(const expected of playlist('prt_fild08').slice(1).concat(playlist('prt_fild08')[0])) {
        await page.locator('#bgm').evaluate(a=>a.dispatchEvent(new Event('ended')));
        await page.waitForFunction(s=>document.querySelector('#bgm').currentSrc.endsWith(s),expected);
      }
      step('South Gate playlist advances and wraps to supplied track');
      fixture.state.map='g8l_hub';fixture.state.job={classId:0,baseLevel:10,jobLevel:10,skillPoint:2};
      await page.waitForFunction(s=>document.querySelector('#bgm').currentSrc.endsWith(s), playlist('g8l_hub')[0]);
      for(const expected of playlist('g8l_hub').slice(1).concat(playlist('g8l_hub')[0])) {
        await page.locator('#bgm').evaluate(a=>a.dispatchEvent(new Event('ended')));
        await page.waitForFunction(s=>document.querySelector('#bgm').currentSrc.endsWith(s),expected);
      }
      step('World Tree exact first track and PC-approved three-track rotation/wrap');
      await openJob();assert.match(await page.locator('.job-change-scene').innerText(),/還有 2 點技能點數/);
      assert.equal(await page.locator('.job-change-choice').count(),0);await overflow();
      await page.screenshot({path:path.join(output,`${viewport.width}-points-blocked.png`)});
      step('Native-shaped unspent points display clear blocker with no job choices');
      fixture.state.job.skillPoint=0;await openJob();
      assert.equal(await page.locator('.job-change-choice').count(),6);
      await confirmJob();await page.locator('.job-change-success').waitFor();
      await page.waitForFunction(()=>window.jobAudioEvents.some(e=>e.started));
      const sounds=await page.evaluate(()=>window.jobAudioEvents.filter(e=>e.started));
      assert.equal(sounds.length,1);
      const model=await page.locator('#paperdollBodyLayer').evaluate(e=>e.style.backgroundImage);
      assert.ok(model && !/novice/i.test(model));
      assert.equal(fixture.metrics.jobPosts.length,1);step('Novice first job receipt/readback, updated original model and levelUp playback once');
      await page.waitForTimeout(1500);assert.equal(await page.evaluate(()=>window.jobAudioEvents.filter(e=>e.started).length),1);
      await page.locator('#game > nav.tabs > [data-tab="hunt"]').click();
      await page.reload();await enter();await page.waitForTimeout(500);
      assert.equal(await page.evaluate(()=>window.jobAudioEvents.length),0);
      step('Refresh/reconciliation does not replay success sound');
      fixture.state.job={classId:1,baseLevel:40,jobLevel:40,skillPoint:0};
      await page.locator('#quickAudio').click();assert.equal(await page.locator('#quickAudio').getAttribute('data-audio-state'),'muted');
      await openJob();await confirmJob();await page.locator('.job-change-success').waitFor();await page.waitForTimeout(1500);
      assert.equal(await page.evaluate(()=>window.jobAudioEvents.length),0);
      assert.equal(await page.locator('#bgm').evaluate(a=>a.muted),true);
      step('Second-job confirmation preserves mute for both sound and BGM');
      fixture.state.map='prontera';
      await page.waitForFunction(()=>document.querySelector('#bgm').currentSrc.endsWith('08-prontera.mp3'));
      assert.equal(await page.locator('#bgm').evaluate(a=>a.loop),true);
      const navHtml = realPage.index.slice(realPage.index.indexOf('<nav class="tabs">'), realPage.index.indexOf('</nav>'));
      const pageNav = [...navHtml.matchAll(/<button[^>]*data-tab="([^"]+)"/g)].map((match) => match[1]);
      assert.equal(await page.locator('#game > nav.tabs > button[data-tab]').count(), pageNav.length);
      await overflow();await page.screenshot({path:path.join(output,`${viewport.width}-job-audio.png`)});
      step('Other-map original mapping, source-defined navigation and no horizontal overflow');
    } finally {await context.close();await new Promise(resolve=>fixture.server.close(resolve));}
  }
  assert.deepEqual(errors,[]);
} finally {await browser?.close();fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({layer:'REAL_APP_ISOLATED_SYNTHETIC_HTTP',results,errors,humanHeard:'NOT_MEASURED',productionTouched:false},null,2));}
console.log(`PASS ${results.length} isolated Desktop/Mobile job-audio checks`);
