const fs=require('fs'),assert=require('assert/strict');const{chromium}=require('C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const origin=process.env.G95_ISOLATED_ORIGIN,out=process.env.G95_LOGOUT_EVIDENCE;
assert.ok(origin&&out);assert.equal(new URL(origin).hostname,'127.0.0.1');assert.notEqual(new URL(origin).port,'8788');
(async()=>{
 const fixture=await(await fetch(origin+'/__fixture/status')).json();assert.equal(fixture.isolated,true);
 const result={kind:'ISOLATED_FULL_APP_LOGOUT',before:fixture.telemetry,flows:[],errors:[],pass:false};
 const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 try{for(const kind of ['selectLogout','logout']){
  const page=await browser.newPage();page.on('console',m=>{if(m.type()==='error')result.errors.push(m.text())});page.on('pageerror',e=>result.errors.push(e.message));
  await page.goto(origin);await page.locator('#loginSubmit:not([disabled])').waitFor();await page.locator('#username').fill('isolated_g95');await page.locator('#password').fill('fixture-only');await page.locator('#loginSubmit').click();await page.locator('#selectEnter').waitFor({state:'visible'});
  if(kind==='logout'){await page.locator('#selectEnter').click();await page.locator('#game:not(.hidden)').waitFor();}
  await page.waitForTimeout(500);await page.locator('#'+kind).click();await page.locator('#loginSubmit').waitFor({state:'visible'});await page.waitForTimeout(1200);
  result.flows.push({kind,after:(await(await fetch(origin+'/__fixture/status')).json()).telemetry});await page.close();
 }
 result.after=(await(await fetch(origin+'/__fixture/status')).json()).telemetry;assert.equal(result.after.anonymous-result.before.anonymous,0);assert.deepEqual(result.errors,[]);result.pass=true;
 }catch(e){result.failure=e.message;process.exitCode=1}finally{await browser.close();fs.writeFileSync(out,JSON.stringify(result,null,2));console.log(JSON.stringify(result));}
})().catch(e=>{console.error(e);process.exitCode=1});
