import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Isolated browser presentation matrix. This fixture proof is not live gameplay acceptance.
const args = Object.fromEntries(process.argv.slice(2).map((v,i,a)=>v.startsWith('--')?[v.slice(2),a[i+1]]:null).filter(Boolean));
assert.equal(args.fixture, 'true', 'Explicit isolated fixture required');
assert.ok(args.origin && args.evidence, '--origin and --evidence required');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless:true });
fs.mkdirSync(args.evidence,{recursive:true});
const results=[], errors=[], requests=[];
let completed=false;
// G8L-211 P1-C: five top-level keys on phone and desktop; off-bar destinations keep their own entrances.
// --themes limits the matrix when the private UI-theme package is not materialised (themes then
// fall back to default by design); the default remains the full matrix.
const themes=(args.themes??'default,heroine-roxy').split(',').filter(Boolean);
const ids=['hunt','quests','equipment','inventory','mapInfo','rankings']; // 系統 is the 更多 menu now (G8L-211 P1-B)
try {
  for (const width of [1440,390,360]) for (const theme of themes) {
    const context=await browser.newContext({viewport:{width,height:width===1440?1000:844},deviceScaleFactor:1});
    await context.addInitScript(({theme})=>{
      localStorage.setItem('ghost-island.ui-theme.v1',theme);
      localStorage.setItem('ghost-island.ui-theme-rotation.v1','{}');
    },{theme});
    const page=await context.newPage();
    page.on('pageerror',e=>errors.push({width,theme,error:e.message}));
    page.on('request',r=>{if(r.url().includes('login-background-lofi-')) requests.push({width,theme,url:r.url()});});
    await page.goto(args.origin);
    await page.locator('#selectEnter').waitFor({state:'visible'});
    const before=[...new Set(requests.filter(r=>r.width===width&&r.theme===theme).map(r=>r.url.match(/lofi-\d\d/)?.[0]))];
    assert.equal(before.length,1,'Entry must load one background scene');
    await page.locator('#selectEnter').click();
    await page.locator('#game:not(.hidden)').waitFor();
    await page.waitForTimeout(400);
    // The service mock has the same designated identity; only the isolated fixture uses this seam.
    await page.evaluate(()=>{ window.getServiceEntryIdentity=()=>150001; });
    const navigate=async id=>{
      const button=page.locator('#game .tabs > button[data-tab="'+id+'"]');
      if(await button.isVisible())await button.click();else await button.evaluate(el=>el.click()); // off-bar pages have no phone entrance until P1-C/D/F (P1-B retired the 更多 drawer): reach them by DOM click
      await page.locator('#'+id+'.active').waitFor();
    };
    for(const id of ids){
      await navigate(id);await navigate(id);
      await page.locator('#'+id).scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      const result=await page.evaluate(({width,theme,id})=>{
        const nav=document.querySelector('#game .tabs');
        const panel=document.getElementById(id), r=panel.getBoundingClientRect();
        const visibleKeys=[...nav.querySelectorAll('button')].filter(b=>b.getClientRects().length);
        return {width,theme,id,overflow:document.documentElement.scrollWidth>innerWidth+1,panelWidth:r.width,
          visibleTabs:visibleKeys.length, visibleTabIds:visibleKeys.map(b=>b.dataset.tab),
          bodyBackground:getComputedStyle(document.body).backgroundImage,
          theme:document.documentElement.dataset.uiTheme};
      },{width,theme,id});
      results.push(result);
      assert.equal(result.overflow,false,`overflow ${width} ${theme} ${id}`);
      assert.equal(result.visibleTabs,5);
      assert.deepEqual(result.visibleTabIds,['hunt','quests','lobby','equipment','inventory']);
      assert.equal(result.theme,theme);
      if(id==='equipment'){
        const alignment=await page.evaluate(()=>{
          const stage=document.getElementById('paperdollStage').getBoundingClientRect();
          const sprite=document.getElementById('paperdollSprite').getBoundingClientRect();
          return Math.abs(stage.x+stage.width/2-sprite.x-sprite.width/2);
        });
        assert.ok(alignment<1,'Paperdoll must remain centered in the responsive stage');
      }
      await page.screenshot({path:path.join(args.evidence,`${width}-${theme}-${id}.png`)});
    }
    { // 更多 is the top bar's system menu (G8L-211 P1-B, replaces the bottom 更多 sheet): Esc and an outside tap close it
      await page.locator('#topBarMore').click();
      assert.equal(await page.locator('#topBarMenu').isVisible(),true);
      assert.equal(await page.locator('#topBarMenu [data-subtabs="system"] button:visible').count(),6);
      await page.screenshot({path:path.join(args.evidence,`${width}-${theme}-more.png`)});
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#topBarMore').getAttribute('aria-expanded'),'false');
      await page.locator('#topBarMore').click();
      await page.mouse.click(1,Math.round(page.viewportSize().height/2));
      assert.equal(await page.locator('#topBarMore').getAttribute('aria-expanded'),'false');
    }
    await page.locator('#topBarMore').click();
    await page.locator('[data-subtabs="system"] button[data-subtab="interface"]').click();
    await page.locator('.game-bg-tile[data-scene="05"]').click();
    assert.equal(await page.evaluate(()=>localStorage.getItem('ghost-island.game-background.v1')),'05');
    await page.reload();await page.locator('#selectEnter').click();
    assert.match(await page.evaluate(()=>getComputedStyle(document.body).backgroundImage),/lofi-05-/);
    assert.equal(await page.locator('#quickAudio').getAttribute('aria-pressed'),'false');
    await page.locator('#quickAudio').click();
    assert.equal(await page.locator('#quickAudio').getAttribute('aria-pressed'),'true');
    await page.locator('#quickAudio').click();
    assert.equal(await page.locator('#quickAudio').getAttribute('aria-pressed'),'false');
    await context.close();
  }
  assert.equal(errors.length,0,JSON.stringify(errors));
  completed=true;
} finally {
  fs.writeFileSync(path.join(args.evidence,'report.json'),JSON.stringify({kind:'ISOLATED_BROWSER_PRESENTATION',pass:completed,results,errors,requests},null,2));
  await browser.close();
}
console.log(JSON.stringify({pass:true,cases:results.length,errors}));
