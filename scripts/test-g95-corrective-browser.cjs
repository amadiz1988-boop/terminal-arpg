const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {chromium}=require('C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base=process.env.G95_ISOLATED_ORIGIN,out=process.env.G95_BROWSER_EVIDENCE;
assert.ok(base&&out,'EXPLICIT_ISOLATED_INPUTS_REQUIRED');
assert.ok(['127.0.0.1','localhost'].includes(new URL(base).hostname)&&new URL(base).port!=='8788','ISOLATED_ONLY');fs.mkdirSync(out,{recursive:true});
const creds={username:'isolated_g95',password:'fixture-only'};
const e={kind:'ISOLATED_BROWSER_PRESENTATION_NOT_LIVE',pass:false,results:[],controls:[],errors:[],consoleErrors:[],failedRequests:[],apiResults:[],serviceStates:[],appearance:[],backgrounds:[],themes:[]};
const save=()=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify({...e,traces:traces.map(t=>t.evidence)},null,2));
const ids=['hunt','quests','character','skills','equipment','inventory','refine','merchant','kafra','mapInfo','rankings','system'];
let browser;
const traces=[];
(async()=>{
 assert.equal((await (await fetch(base+'/__fixture/status')).json()).isolated,true,'ISOLATED_FIXTURE_MARKER_REQUIRED');
 const {attachEvidence,assertAcceptanceIdentity}=await import('./lib/g95-acceptance-harness.mjs');
 assertAcceptanceIdentity({isTest:true,canLogin:true,groupId:0,accountId:1,charId:150001,onboarding:{complete:true},restorable:true});
 browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 for(const width of [1440,390,360]){
  const context=await browser.newContext({viewport:{width,height:width===1440?900:width===390?844:800},deviceScaleFactor:1});
  // Consume a response clone for observability when the application checks only status.
  // The original fetch/Response/status/body and request dispatch remain untouched.
  await context.addInitScript(()=>{
    const original=window.fetch;
    window.fetch=function(...args){return original.apply(this,args).then(response=>{
      if(new URL(response.url).pathname.startsWith('/api/')&&response.headers.get('content-type')?.includes('application/json'))
        response.clone().arrayBuffer().catch(()=>{});
      return response;
    });};
  });
  const page=await context.newPage(),screenshot=name=>page.screenshot({path:path.join(out,width+'-'+name+'.png')});
  let phase='LOGIN';
  const trace=attachEvidence(page,{width,phase:()=>phase});traces.push(trace);
  const click=async (locator,label)=>trace.action(label??String(locator),()=>page.locator(locator).click());
  page.on('pageerror',er=>e.errors.push({width,message:er.message}));page.on('console',m=>{if(m.type()==='error')e.consoleErrors.push({width,phase,message:m.text(),location:m.location(),at:new Date().toISOString()})});
  page.on('requestfailed',r=>e.failedRequests.push({width,url:r.url(),reason:r.failure()?.errorText}));
  page.on('response',r=>{const u=new URL(r.url());if(u.pathname.startsWith('/api/'))e.apiResults.push({width,phase,path:u.pathname,status:r.status(),method:r.request().method(),at:new Date().toISOString()});});
  const sceneRequests=[];page.on('request',r=>{if(/login-background-lofi-\d\d/.test(r.url()))sceneRequests.push(r.url())});
  await page.goto(base);await page.locator('#loginSubmit:not([disabled])').waitFor();await screenshot('login');
  const uiKit=page.locator('link[href^="/ro-ui-kit.css?"]');assert.equal(await uiKit.count(),1);assert.equal(await uiKit.getAttribute('href'),(await import('./lib/dashboard-asset-version-test.mjs')).dashboardAssetUrl('ro-ui-kit.css'));
  const authAudioBefore=await page.locator('#authAudio').getAttribute('aria-pressed');
  await click('#authAudio');assert.notEqual(await page.locator('#authAudio').getAttribute('aria-pressed'),authAudioBefore);await click('#authAudio');assert.equal(await page.locator('#authAudio').getAttribute('aria-pressed'),authAudioBefore);
  await page.locator('#username').fill(creds.username);await page.locator('#password').fill(creds.password);await click('#loginSubmit');
  await page.locator('#selectEnter').waitFor({state:'visible'});
  assert.equal((await (await context.request.get(base+'/api/session')).json()).account.characterId,150001);
  await screenshot('character-select');
  const loginScene=[...new Set(sceneRequests.map(u=>u.match(/lofi-(\d\d)/)[1]))];assert.equal(loginScene.length,1,'Login loads one scene only');
  await click('#selectEnter');await page.locator('#game:not(.hidden)').waitFor();
  phase='GAME';
  const nav=async id=>{
    console.log('NAV_BEGIN',width,id,trace.barrier.observedAt);trace.assertClean(); const service=['merchant','kafra','refine'].includes(id);
    if(service)await trace.barrier.beforeAction();
    const b=page.locator('#game .tabs > button[data-tab="'+id+'"]');
    if(!await b.isVisible())await click('.nav-more-button','MORE');
    await trace.action('NAV_'+id,()=>b.click());await page.locator('#'+id+'.active').waitFor();
    if(service){
      await page.waitForFunction(id=>['READY','ERROR'].includes(document.getElementById(id).dataset.serviceState),id,{timeout:40000});
      console.log('DRAIN',width,id);await trace.drain();trace.assertClean();
      assert.equal(await page.locator('#'+id).getAttribute('data-service-state'),'READY');
      if(trace.barrier.inflight){
        const commandId=trace.barrier.inflight;
        const response=await context.request.get(base+'/api/ro/agents/150001/ownership/commands/'+commandId);
        assert.equal(response.status(),200);const c=(await response.json()).command;
        const sr=await context.request.get(base+'/api/'+id);assert.equal(sr.status(),200);const snap=await sr.json();
        assert.equal(snap.charId,c.charId);assert.ok(snap.revision>=c.resultingRevision);
        const readback={charId:snap.charId,revision:snap.revision,verified:true,body:snap};
        trace.barrier.observeTerminal(c,readback);console.log('TERMINAL',width,id,commandId);
        for(const r of trace.evidence.requests.filter(r=>r.COMMAND_ID===commandId))r.AUTH_READBACK=readback;
      }
    }
  };
  const bg=await page.evaluate(()=>getComputedStyle(document.body).backgroundImage);assert.ok(bg.includes('lofi-'+loginScene[0]+'-'));e.controls.push({width,control:'UI_LOGIN_SELECT_AUDIO_ONE_SCENE',pass:true});
  const compact=await page.evaluate(()=>{
   const brand=document.querySelector('#game .brand'),cluster=brand.querySelector('.game-status-cluster');
   const b=brand.getBoundingClientRect(),c=cluster.getBoundingClientRect();
   return {brandChildren:[...brand.children].map(n=>n.className),clusterIds:[...cluster.children].map(n=>n.id),rightGap:b.right-c.right,
    primary:[...document.querySelectorAll('#game .tabs > button.nav-primary')].map(n=>({id:n.dataset.tab,visible:!!n.getClientRects().length,width:n.getBoundingClientRect().width,height:n.getBoundingClientRect().height})),
    floorResources:performance.getEntriesByType('resource').filter(r=>/ro-floor-theme/.test(r.name)).map(r=>r.name),theme:document.documentElement.dataset.uiTheme};
  });
  assert.deepEqual(compact.brandChildren,['game-status-cluster']);assert.deepEqual(compact.clusterIds,['quickAudio','worldLamp','logout']);assert.ok(Math.abs(compact.rightGap)<2);
  assert.deepEqual(compact.primary.map(n=>n.id),['hunt','skills','equipment','inventory']);assert.equal(compact.floorResources.length,0);assert.equal(compact.theme,'default');
  if(width<720)assert.ok(compact.primary.every(n=>n.visible&&n.width>=44&&n.height>=44));
  e.controls.push({width,control:'COMPACT_CLUSTER_FOUR_MOBILE_ENTRIES_NO_FLOOR_DEFAULT_BLUE',pass:true,observed:compact});
  for(const theme of ['default','heroine-roxy']){
   if(theme!=='default'){await nav('system');await click('[data-subtabs="system"] button[data-subtab="interface"]');await click('.ui-theme-card[data-theme-id="heroine-roxy"]');}
   for(const id of ids){
    await nav(id);
    if(['merchant','kafra','refine'].includes(id)){
     await page.waitForFunction(id=>['READY','ERROR','CLOSED'].includes(document.getElementById(id).dataset.serviceState),id,{timeout:40000});
     e.serviceStates.push({width,theme,id,state:await page.locator('#'+id).getAttribute('data-service-state'),text:await page.locator('#'+id+' .service-entry-status').textContent().catch(()=>null)});
    }
    await nav(id);await page.locator('#'+id).scrollIntoViewIfNeeded();await page.waitForTimeout(250);
    const r=await page.evaluate(({width,theme,id})=>{const panel=document.getElementById(id),rect=panel.getBoundingClientRect();return{width,theme,id,overflow:document.documentElement.scrollWidth>innerWidth+1,panelWidth:rect.width,visibleTabs:[...document.querySelectorAll('#game .tabs > button')].filter(b=>b.getClientRects().length).length,appliedTheme:document.documentElement.dataset.uiTheme,background:getComputedStyle(document.body).backgroundImage,active:panel.classList.contains('active')};},{width,theme,id});
    e.results.push(r);save();assert.equal(r.overflow,false,JSON.stringify(r));assert.equal(r.active,true);assert.equal(r.visibleTabs,width===1440?12:5);assert.equal(r.appliedTheme,theme);
    if(theme!=='default'){
     const art=await page.evaluate(()=>[...document.querySelectorAll('#game .window, #game .hunt-toolbar, #game .console')].filter(n=>n.getClientRects().length).flatMap(n=>{
      const s=getComputedStyle(n),images=s.backgroundImage.match(/url\([^)]*\/assets\/ui-themes\/heroine-[^)]*\)/g)||[];
      return images.length?[{id:n.id,classes:n.className,images,attachment:s.backgroundAttachment,repeat:s.backgroundRepeat,size:s.backgroundSize,position:s.backgroundPosition}]:[];
     }));
     assert.ok(art.length>0);assert.equal(new Set(art.flatMap(a=>a.images)).size,1,'one shared character image across window slices');
     assert.ok(art.every(a=>a.images.length===1&&a.attachment.includes('fixed')&&a.repeat.includes('no-repeat')));
     assert.ok(!r.background.includes('/assets/ui-themes/heroine-'),'character art remains in windows');
     e.appearance.push({width,theme,id,pass:true,art});
    }
    if(id==='equipment'){const delta=await page.evaluate(()=>{const a=document.getElementById('paperdollStage').getBoundingClientRect(),b=document.getElementById('paperdollSprite').getBoundingClientRect();return Math.abs(a.x+a.width/2-b.x-b.width/2)});assert.ok(delta<1);}
    const observedControls=await page.locator('#'+id).evaluate(panel=>[...panel.querySelectorAll('button,input,select,textarea,a[href],[role="button"]')].filter(n=>n.getClientRects().length).map(n=>{
     const r=n.getBoundingClientRect();return {id:n.id,tag:n.tagName,role:n.getAttribute('role'),label:(n.getAttribute('aria-label')||n.textContent||n.getAttribute('placeholder')||'').trim().slice(0,100),disabled:!!n.disabled||n.getAttribute('aria-disabled')==='true',width:r.width,height:r.height,rendered:r.width>0&&r.height>0};
    }));
    e.controls.push({width,theme,panel:id,control:'VISIBLE_CONTROL_INVENTORY_READ_ONLY',observedControls});
    fs.writeFileSync(path.join(out,width+'-'+theme+'-'+id+'-dom.json'),JSON.stringify({observed:r,controls:observedControls,panelText:await page.locator('#'+id).innerText()},null,2));
    await screenshot(theme+'-'+id);
    const subtabBar=page.locator('#'+id+' [data-subtabs]');
    if(await subtabBar.count()){
     const names=await subtabBar.locator('button[data-subtab]').evaluateAll(nodes=>nodes.map(n=>n.dataset.subtab));
     for(const name of names){
      const button=subtabBar.locator('button[data-subtab="'+name+'"]');await button.click();
      assert.equal(await button.getAttribute('aria-selected'),'true');
      const groups=page.locator('#'+id+' > [data-subtab-group="'+name+'"]');
      assert.ok(await groups.count()>0);
      for(const group of await groups.all())assert.equal(await group.isVisible(),true);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
      e.controls.push({width,theme,panel:id,control:'SUBTAB_CLICK_AND_VISIBLE_READBACK',subtab:name,pass:true});
      await screenshot(theme+'-'+id+'-'+name);
     }
     await subtabBar.locator('button[data-subtab="'+names[0]+'"]').click();
    }
    if(id==='character'&&theme==='default'){
     const reset=page.locator('#resetStats');if(await reset.isEnabled()){
      await reset.click();await page.locator('#characterResetConfirm:not(.hidden)').waitFor();await screenshot('reset-dialog');await click('#resetConfirmCancel');
      await reset.click();await page.keyboard.press('Escape');assert.equal(await page.locator('#characterResetConfirm').isVisible(),false);e.controls.push({width,control:'STAT_RESET_CANCEL_REOPEN_ESCAPE_NO_MUTATION',pass:true});
     }
    }
   }
   if(width<720){
    await click('.nav-more-button');assert.equal(await page.locator('#game .tabs > button[data-tab]:visible').count(),12);await screenshot(theme+'-more');
    await page.keyboard.press('Escape');assert.equal(await page.locator('.nav-more-button').getAttribute('aria-expanded'),'false');
    await click('.nav-more-button');await page.locator('.nav-backdrop').click({position:{x:4,y:4}});assert.equal(await page.locator('.nav-more-button').getAttribute('aria-expanded'),'false');e.controls.push({width,theme,control:'MORE_REOPEN_ESCAPE_BACKDROP',pass:true});
   }
  }
  await nav('system');await click('[data-subtabs="system"] button[data-subtab="interface"]');
  assert.equal(await page.locator('.game-bg-tile').count(),11);
  for(let n=1;n<=10;n++){
   const scene=String(n).padStart(2,'0'),tile=page.locator('.game-bg-tile[data-scene="'+scene+'"]');await tile.click();
   await page.waitForFunction(id=>getComputedStyle(document.body).backgroundImage.includes('lofi-'+id+'-'),scene);
   const decoded=await page.evaluate(async()=>{
    const urls=[...getComputedStyle(document.body).backgroundImage.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map(m=>m[1]);
    return Promise.all(urls.map(async src=>{const img=new Image();img.src=src;await img.decode();return {src,width:img.naturalWidth,height:img.naturalHeight}}));
   });
   assert.ok(decoded.length>0&&decoded.every(img=>img.width>0&&img.height>0));
   assert.equal(await tile.getAttribute('aria-pressed'),'true');await screenshot('background-'+scene);
   e.backgrounds.push({width,scene,pass:true,decoded,background:await page.evaluate(()=>getComputedStyle(document.body).backgroundImage)});save();
  }
  for(const theme of ['heroine-roxy','heroine-eris','heroine-sylphie','heroine-red-dress']){
   await click('.ui-theme-card[data-theme-id="'+theme+'"]');
   await page.waitForFunction(id=>document.documentElement.dataset.uiTheme===id,theme);
   const colors=await page.evaluate(()=>({top:getComputedStyle(document.documentElement).getPropertyValue('--ui-theme-bar-top').trim(),bottom:getComputedStyle(document.documentElement).getPropertyValue('--ui-theme-bar-bottom').trim(),logout:getComputedStyle(document.querySelector('#logout')).backgroundImage,glass:getComputedStyle(document.querySelector('#game')).getPropertyValue('--glass-blue').trim(),title:getComputedStyle(document.querySelector('#system .titlebar')).backgroundImage}));
   const rgb=h=>{const v=h.replace('#','');return 'rgb('+[0,2,4].map(n=>parseInt(v.slice(n,n+2),16)).join(', ')+')'};
   assert.ok(colors.logout.includes(rgb(colors.top))&&colors.logout.includes(rgb(colors.bottom)));assert.ok(colors.glass.includes(colors.top)&&colors.glass.includes(colors.bottom));
   await screenshot('theme-'+theme);e.themes.push({width,theme,pass:true,colors});save();
  }
  await click('.ui-theme-card[data-theme-id="heroine-roxy"]');await click('.game-bg-tile[data-scene="05"]');
  await page.reload();await click('#selectEnter');await page.locator('#game:not(.hidden)').waitFor();
  assert.match(await page.evaluate(()=>getComputedStyle(document.body).backgroundImage),/lofi-05-/);assert.equal(await page.evaluate(()=>document.documentElement.dataset.uiTheme),'heroine-roxy');
  const gameAudioBefore=await page.locator('#quickAudio').getAttribute('aria-pressed');
  await click('#quickAudio');assert.notEqual(await page.locator('#quickAudio').getAttribute('aria-pressed'),gameAudioBefore);await click('#quickAudio');assert.equal(await page.locator('#quickAudio').getAttribute('aria-pressed'),gameAudioBefore);
  await nav('system');await click('[data-subtabs="system"] button[data-subtab="interface"]');await click('.game-bg-tile[data-scene="random"]');await click('.ui-theme-card[data-theme-id="default"]');
  e.controls.push({width,control:'BACKGROUND_11_CHOICES_THEME_PERSIST_RELOAD_AUDIO',pass:true});
  await page.waitForTimeout(700);
  phase='LOGOUT';await click('#logout');await page.locator('#loginSubmit').waitFor({state:'visible'});e.controls.push({width,control:'UI_LOGOUT',pass:true});await trace.drain();trace.assertClean();save();await context.close();
 }
 assert.equal(e.results.length,72);assert.equal(e.errors.length,0,JSON.stringify(e.errors));assert.equal(e.consoleErrors.length,0,JSON.stringify(e.consoleErrors));const f=await (await fetch(base+'/__fixture/status')).json();assert.equal(f.telemetry.anonymous,0);e.telemetry=f.telemetry;e.pass=true;save();
})().catch(er=>{e.failure=er.stack;save();process.exitCode=1}).finally(async()=>{save();console.log(JSON.stringify({pass:e.pass,cases:e.results.length,controls:e.controls.length,errors:e.errors,consoleErrors:e.consoleErrors,failure:e.failure}));await browser?.close()});
