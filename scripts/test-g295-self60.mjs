import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync,existsSync} from 'node:fs';
import {join,extname} from 'node:path';

const overlay=process.env.G295_OVERLAY || join(import.meta.dirname,'..');
const root=process.env.G295_STATIC_BASE || overlay;
const dash='ops/ro-stack/dashboard/';
const PHONE={width:393,height:852}, DESKTOP={width:1440,height:900};
function read(path) {
  if(path==='public/ro/client/skills/KN_TWOHANDQUICKEN.png' && process.env.G295_SKILL_PNG)
    return readFileSync(process.env.G295_SKILL_PNG);
  const local=join(overlay,path);
  if(process.env.G295_FIXTURES && existsSync(join(process.env.G295_FIXTURES,path)))
    return readFileSync(join(process.env.G295_FIXTURES,path));
  return readFileSync(existsSync(local)?local:join(root,path));
}
async function openPage(browser,size) {
  const page=await browser.newPage({viewport:size, isMobile:size===PHONE, hasTouch:size===PHONE,serviceWorkers:'block', reducedMotion:'reduce'});
  page.setDefaultTimeout(6500);
  page.errors=[]; page.posted=[];
  page.on('pageerror',e=>{page.errors.push(e.message);console.error(e.message)});
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url()),p=url.pathname;
    if(req.method()!=='GET') page.posted.push(p);
    const miss=()=>route.fulfill({status:404,body:''});
    if(url.origin!=='http://localhost'||p.startsWith('/api/')||req.method()!=='GET'||p.includes('..')||p.includes('%')) return miss();
    const file=p==='/'?'index.html':p.slice(1);
    const type={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml'}[extname(file)];
    if(!type)return miss();
    try{
      let body=read((p.startsWith('/ro/')?'public/':dash)+file);
      if(file==='index.html')body=body.toString().replace('<head>', '<head><meta name="auction-asset-root" content="/api/auction/assets/">');
      return route.fulfill({contentType:type,body});
    }catch{return miss()}
  });
  await page.goto('http://localhost/');
  await page.evaluate(()=>{document.querySelector('#auth').classList.add('hidden');document.querySelector('#game').classList.remove('hidden')});
  await page.waitForFunction(()=>typeof setCharacterHeader==='function' && window.GhostIslandHuntSettings);
  return page;
}
import {createHash} from 'node:crypto';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');

for (const size of [DESKTOP, PHONE]) test('G8L-295 SELF 60 ' + size.width, async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await openPage(browser, size);
  const catalog = await page.evaluate(async () => (await fetch('/ro/data/skill-trees.json')).json());
  assert.ok(Object.values(catalog.jobs).some(job=>job.skills.some(s=>s.id===60 && s.handle==='KN_TWOHANDQUICKEN')));
  await page.locator('[data-tab="hunt"]').first().evaluate(el => el.click());
  await page.evaluate(async catalog => {
    const {defaultCanonicalConfig} = await import('/config-schema.mjs');
    await import('/hunt-settings.js');
    skillTreeData = catalog;
    lastState = {character: {charId: 7, classId: 0}, derived: {}};
    stateDeltaClient.handle('full', {cid: 7, epoch: 'self', seq: 1, f: {
      map: 'prt_fild08', grind: {map: 'prt_fild08'}, phase: 'AUTO_FARM',
      sk: {reset: true, rows: [[60, 5, false]], removed: [], more: false},
    }});
    await GhostIslandHuntSettings.mount(document.querySelector('#configEditor'), {
      getContext: huntSettingsContext, adapter: {
        getConfig: async () => ({config: defaultCanonicalConfig(0), execution: {editable: true, capabilities: {'supply.weightTriggerPercent': 'SUPPORTED'}}}),
      },
    });
    document.querySelector('#configEditor [data-tab="huntSkills"]').click();
  }, catalog);
  let seq = 1;
  const push = f => page.evaluate(frame => {
    stateDeltaClient.handle('delta', frame);
    if (pushApplyFailed) throw Error('push failed');
  }, {cid: 7, epoch: 'self', seq: ++seq, f});
  const rail = page.locator('#huntPassiveBuffs');
  const box = page.locator('[data-passive-buffs]');
  const check = async (status, lv = 5, show = status === '生效中') => {
    const on = status === '生效中';
    assert.deepEqual(await box.locator('.hs-txt').allTextContents(),
      ['雙手劍加速 Lv ' + lv + '僅自身・需雙手劍・' + status]);
    assert.equal(await rail.isVisible(), show);
    assert.equal(await rail.locator('img').count(), Number(show));
    if (!on) assert.equal(await box.locator('img').count(), 0);
    else assert.equal(await box.locator('img').count(),1);
    if (show) assert.deepEqual(await rail.locator('img').evaluate(i => [i.getAttribute('src'), i.alt]),
      ['/ro/client/status/twohandquicken.png', '雙手劍加速 Lv ' + lv]);
  };
  await check('等候伺服器確認');
  assert.equal(await page.evaluate(()=>lastState.derived.passiveBuffs),null);
  const pb = [[60, 4, 7]];
  const requests = [];
  page.on('request', req => { if (req.url().includes('/api/farm-map-availability')) requests.push(req.url()); });
  await push({pb});
  await check('生效中',4,false); // no catalog yet
  const towns = 'prontera izlude moc_ruins geffen payon pay_arche alberta aldebaran yuno lighthalzen einbroch einbech comodo umbala amatsu gonryun ayothaya louyang hugel rachel veins brasilis morocc moscovia g8l_hub'.split(' ');
  await page.evaluate(towns => {
    const row = map => ({map,kind:'farm',farmSelectionAvailable:true});
    const wild = ['prt_fild08','prt_fild05','cmd_fild07',...towns,'town_category','flagged','closed'].map(row);
    const caves = [row('pay_dun01')];
    const maps = [...wild,...caves].map(x=>({...x,farmSelectionAvailable:x.map!=='closed'}));
    const townRows = towns.filter(x=>!['morocc','moscovia'].includes(x)).map(map=>({map,kind:'town'}));
    townRows.push(...['prt_fild05','cmd_fild07'].map(map=>({map,locationClass:'FIELD_SAVE_HUB'})));
    farmMapAvailabilityData = {maps,towns:townRows,destinationList:{wild,caves,towns:townRows},
      worldMap:{maps:Object.fromEntries(maps.map(({map})=>[map,{normalMonsterCount:5,...(map==='flagged'?{townFlag:true}:{}),
        category:map==='town_category'?'TOWN':map==='pay_dun01'?'NORMAL_DUNGEON':'NORMAL_FIELD'}]))}};
  },towns);
  const move = map => push({map,grind:{map}});
  await move('prt_fild08');
  await check('生效中',4);
  for (const map of [...towns,'town_category','flagged','unknown_fild01','closed']) {
    await move(map);
    await check('生效中',4,false);
  }
  for (const map of ['prt_fild05','cmd_fild07','pay_dun01']) {
    await move(map);
    await check('生效中',4);
  }
  await push({map:'prt_fild08'});
  await check('生效中',4,false);
  await move('prt_fild08');
  assert.deepEqual(requests,[]);
  console.log(size.width,'PASS towns',towns.length,'unknown / closed / category / field / dungeon / mismatched target, map requests',requests.length);
  await push({pb});
  await check('生效中', 4);
  await push({map: 'prt_fild08'});
  await check('生效中', 4);
  await push({pb: []});
  await check('未生效');
  await push({pb});
  await check('生效中', 4);
  for (const source of [8, 9, 10]) {
    await push({pb: [[60, 5, source]]});
    await check('未生效');
    assert.deepEqual(await page.evaluate(() => lastState.derived.passiveBuffs), [[60, 5, source]]);
  }
  await push({pb: [[60, 0, 7], [60, 1], ['60', 5, 7], [60, 5, -1]]});
  await check('未生效');
  await push({pb, map: 'g8l_hub', grind: {map: 'g8l_hub'}});
  assert.equal(await rail.isVisible(), false);
  await push({map: 'prt_fild08', grind: {map: 'prt_fild08'}});
  await check('生效中', 4);
  await push({pb: [[383, 3, 8], [475, 1, 7]]});
  await check('未生效');
  await push({pb:[[383,1,7],...pb,[475,2,7],[60,9,10]]});
  await check('生效中',4);
  for(const [container,src,expected] of [
    [rail,'/ro/client/status/twohandquicken.png','e1257ae4f5ee4baf0eb1d530427222e065b9d7cc91eb9027b2b28eda5f02751b'],
    [box,'/ro/client/skills/KN_TWOHANDQUICKEN.png','af5922c3ff7aa4018c13aab2f301af188d525a71c6b43ff8270709bb87f23535']]){
    const pixels=await container.locator('img').evaluate(async i=>{
      await i.decode();
      const res=await fetch(i.src);
      return [i.getAttribute('src'),i.naturalWidth,i.naturalHeight,res.status,Array.from(new Uint8Array(await res.arrayBuffer()))];
    });
    assert.equal(pixels[0],src);
    assert.equal(pixels[3],200);
    assert.ok(pixels[1]>0 && pixels[2]>0);
    if(container===rail) assert.deepEqual(pixels.slice(1,3),[32,32]);
    assert.equal(createHash('sha256').update(Buffer.from(pixels[4])).digest('hex'),expected);
    console.log(size.width,src,pixels[1],pixels[2],expected);
  }
  const combat=page.locator('#hunt .combat-window');
  const pos=await rail.locator('img').boundingBox(), win=await combat.boundingBox();
  assert.ok(pos.x>=win.x && pos.x<win.x+40 && pos.y>=win.y && pos.y+pos.height<=win.y+win.height);
  await combat.evaluate(x=>x.toggleAttribute('data-odin-capture',true));
  assert.equal(await rail.isVisible(),false);
  await combat.evaluate(x=>x.toggleAttribute('data-odin-capture',false));
  await check('生效中',4);
  await push({supply:{phase:'SUPPLY'}});
  assert.equal(await rail.isVisible(),false);
  await push({supply:null});
  await check('生效中',4);
  await push({phase:'IDLE'});
  assert.equal(await rail.isVisible(),false);
  await push({phase:'AUTO_FARM'});
  await check('生效中',4);
  await push({pb:[]});
  await check('未生效');
  await page.evaluate(()=>{ window.beforeOtherBuff=document.querySelector('#configEditor .hunt-settings'); });
  await push({pb:[[383,3,7],[475,1,7]]});
  assert.ok(await page.evaluate(()=>window.beforeOtherBuff?.isConnected),'other buffs must not rebuild settings');
  await push({sk:{reset:false,rows:[[383,3,false],[475,1,false]],removed:[60],more:false},pb:[[475,1,7],[383,3,7]]});
  assert.equal(await box.count(),0);
  assert.equal(await rail.isVisible(),false);
  assert.deepEqual(page.errors,[]);
  assert.equal(page.posted.includes('/api/config'),false);
});
