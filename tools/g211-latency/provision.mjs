// Normal production UI only. Credentials are durably appended before registration.
import { randomBytes } from 'node:crypto';
import { readFile,writeFile,copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openDb,select,inspectAccount,loadCandidateAccounts,SECRETS_DIR,parseArgs,ROSTER_PATH,DATA_DIR } from './lib-common.mjs';
import { launchBrowser,waitForGame } from './lib-viewer.mjs';
const a=parseArgs(),base=a.base??'http://127.0.0.1:8788',target=Number(a.target??41);
const path=join(SECRETS_DIR,'test-accounts-20261015.json');
const db=await openDb();let browser;let stage='verify';
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await browser?.close();await db.end();process.exit(130);});
const safe=[];const created=[];
try{
 const doc=JSON.parse(await readFile(path,'utf8'));
 const candidates=await loadCandidateAccounts();
 for(const c of candidates){const x=await inspectAccount(db,c.username);if(x?.isTest===1&&x.chars.length===1&&!x.chars.some(x=>x.char_id===150075))safe.push({...c,...x,g211:doc.accounts.find(a=>a.username===c.username)?.g211===true,charId:x.chars[0].char_id});}
 const backup=path+'.bak-g211-'+new Date().toISOString().replace(/[:.]/g,'-');
 await copyFile(path,backup);
 console.log('credential backup saved; existing verified',safe.length);
 browser=await launchBrowser();
 const pending=doc.accounts.filter(x=>x.g211===true&&!safe.some(y=>y.username===x.username));
 while(safe.length<target){
  const c=pending.shift()??{username:'jobtest_211_'+randomBytes(5).toString('hex'),password:randomBytes(21).toString('base64url')+'!A7',g211:true,createdAt:new Date().toISOString()};
  if(!doc.accounts.some(x=>x.username===c.username)){doc.accounts.push(c);await writeFile(path,JSON.stringify(doc,null,2));}
  const ctx=await browser.newContext({viewport:{width:1280,height:800}});
  try{
   stage='registration-ui';
   await ctx.route('**/*',r=>{const q=r.request(),p=new URL(q.url()).pathname;return ['GET','HEAD'].includes(q.method())||q.method()==='POST'&&['/api/account','/api/characters','/api/web-presence'].includes(p)?r.continue():r.abort();});
   const p=await ctx.newPage();await p.goto(base,{waitUntil:'domcontentloaded'});
   await p.fill('#username',c.username);await p.fill('#password',c.password);
   const initialResponse=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/account'&&r.request().method()==='POST');
   await p.click('#loginSubmit');
   const initial=await initialResponse;
   if(initial.status()===429){
    const cooldown=Math.min(360,Number(initial.headers()['retry-after']??300));
    console.log('normal UI rate limit; preserving pending account; cooldown seconds',cooldown);
    pending.unshift(c);await ctx.close();
    for(let remaining=cooldown;remaining>0;remaining-=30){await new Promise(r=>setTimeout(r,Math.min(remaining,30)*1000));console.log('registration cooldown remaining',Math.max(0,remaining-30));}
    continue;
   }
   await Promise.race([p.locator('#passwordConfirm').waitFor({state:'visible'}),p.locator('#characterName').waitFor({state:'visible'}),p.locator('#selectEnter').waitFor({state:'visible'})]);
   if(await p.locator('#passwordConfirm').isVisible()){
    await p.fill('#passwordConfirm',c.password);const res=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/account'&&r.request().method()==='POST');await p.click('#loginSubmit');if((await res).status()!==200)throw new Error('REGISTRATION_HTTP');
   }
   let account=await inspectAccount(db,c.username);
   if(account?.isTest!==1)throw new Error('TEST_FLAG_REQUIRED');
   if(!account.chars.length){
    stage='character-ui';await p.locator('#characterName').waitFor({state:'visible',timeout:30000});await p.fill('#characterName','G211_'+c.username.slice(-10));
    const res=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/characters'&&r.request().method()==='POST');await p.click('#createSubmit');const response=await res;if(!response.ok())throw new Error('CHARACTER_HTTP_'+response.status());
    for(let i=0;i<30;i++){account=await inspectAccount(db,c.username);if(account.chars.length)break;await p.waitForTimeout(500);}
   }
   if(account?.isTest!==1||account.chars.length!==1||account.chars[0].char_id===150075)throw new Error('IDENTITY_INVALID');
   c.accountId=account.accountId;c.characterId=account.chars[0].char_id;
   await writeFile(path,JSON.stringify(doc,null,2));
   safe.push({...c,...account,charId:c.characterId,label:`test-accounts-20261015.json[${doc.accounts.findIndex(x=>x.username===c.username)}]`});created.push(c.characterId);
   console.log(JSON.stringify({verified:safe.length,accountId:c.accountId,charId:c.characterId,isTest:1}));
  }finally{await ctx.close();}
 }
 const roster=safe.sort((x,y)=>Number(y.g211===true)-Number(x.g211===true)).slice(0,target).map((x,i)=>({index:i,label:x.label,accountId:x.accountId,charId:x.charId,newAccount:x.g211===true}));
 await writeFile(ROSTER_PATH,JSON.stringify({schema:1,createdAt:new Date().toISOString(),forbiddenCharId:150075,characters:roster},null,2));
 await writeFile(join(DATA_DIR,'provision-result.json'),JSON.stringify({created:doc.accounts.filter(x=>x.g211===true&&x.characterId).map(x=>x.characterId),createdThisAttempt:created,rosterSize:roster.length,flagMethod:'Normal registration automatically sets is_test=1 for jobtest_ prefix; no direct database writes',backup},null,2));
 console.log('ROSTER_READY',roster.length);
}catch(e){console.error(JSON.stringify({stage,code:e.code??e.name,message:'Stopped without logging credentials'}));process.exitCode=1;}
finally{await browser?.close();await db.end();}
