import {assertG95AppIdentity} from './lib/g95-app-pin.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const root=new URL('../',import.meta.url);
const read=p=>readFileSync(new URL(p,root),'utf8').replace(/\r\n/g,'\n');
const baseline=p=>execFileSync('git',['show',`86430f46d8ca3623af22688beeccb2277c2cf7f5:${p}`],{cwd:root,encoding:'utf8',maxBuffer:8*1024*1024}).replace(/\r\n/g,'\n');
const web='ops/ro-stack/dashboard/';
const html=read(web+'index.html');
test('protected login, character select, r017 shadow and shared styles are unchanged',()=>{
  const auth=s=>s.slice(s.indexOf('    <section id="auth"'),s.indexOf('    <main id="game"'));
  // G8L-108 (PC: REMOVE_FIRST_JOB_INTENT_FROM_CHARACTER_CREATE) supersedes only the create-job fieldset;
  // every other protected auth byte must still equal the G95 baseline.
  const retired=s=>s.replace(/ *<fieldset class="create-job">[\s\S]*?<\/fieldset>\n/,'');
  assert.ok(auth(baseline(web+'index.html')).includes('<fieldset class="create-job">'));
  assert.doesNotMatch(auth(html),/create-job|name="targetJob"|一轉志願/);
  assert.equal(auth(html),retired(auth(baseline(web+'index.html'))));
  for(const f of ['ro-ui-kit.css','styles.css','login-ambient.js'])assert.equal(read(web+f),baseline(web+f),f);
  assert.match(html,/ro-ui-kit.css\?v=r017-select-shadow/);
});
test('reviewed G95 app identity preserves the complete approved product',()=>{
  assertG95AppIdentity(read(web+'app.js'));
});
test('unapproved app edits fail the frozen identity contract',()=>{
  const app=read(web+'app.js');
  for(const changed of [app+'\n// unauthorized',app.replace('authenticated = Boolean(session.account)','authenticated = true'),app.replace('function render','function changedRender')]) {
    assert.notEqual(changed,app);
    assert.throws(()=>assertG95AppIdentity(changed),/UNAUTHORIZED_APP_IDENTITY/);
  }
});
test('floor loader and obsolete top markup are replaced structurally',()=>{
  assert.doesNotMatch(html,/ro-floor-theme|roFloorTheme|id="accountName"/);
  assert.match(html,/class="game-status-cluster"/);
  assert.match(html,/class="game-background-settings"/);
  for(const f of ['game-glass.css','game-background.css','compact-bar.css','game-background.js'])assert.ok(html.includes('/'+f+'?v=glass-v1'));
  // G8L-108 changed only the mobile nav assets; their cache identities move with their bytes.
  assert.ok(html.includes('/mobile-nav.js?v=g108-v4')); assert.ok(html.includes('/mobile-nav.css?v=g108-v2'));
  assert.ok(!/mobile-nav\.(js|css)\?v=glass-v1/.test(html));
  assert.ok(html.indexOf('/game-glass.css')>html.indexOf('/service-entry.css'));
});
// G8L-108 product IA supersedes the G95 twelve-destination nav: World Tree is the single
// player-facing service entry, so Merchant/Refine/Kafra leave the top navigation.
test('game navigation is the nine G8L-108 destinations with World Tree in the Quest slot',()=>{
  const nav=s=>s.match(/<nav class="tabs">([\s\S]*?)<\/nav>/)[1];
  const tabs=[...nav(html).matchAll(/data-tab="([^"]+)">([^<]+)</g)].map(m=>[m[1],m[2]]);
  assert.deepEqual(tabs,[['hunt','掛機'],['quests','世界樹'],['character','能力'],['skills','技能'],['equipment','裝備'],
    ['inventory','道具'],['mapInfo','地圖情報'],['rankings','排行榜'],['system','系統']]);
  for(const id of ['merchant','refine','kafra','card_synthesis','job_change']){
    assert.match(html,new RegExp('class="world-tree-portal"[\\s\\S]*data-tab="'+id+'"'),id+' in World Tree');
    assert.match(html,new RegExp('<section id="'+id+'" class="panel"'),id+' panel retained');
  }
});
test('private Lo-fi record remains the same 132 files',()=>{
  const file='docs/project-control/login-background-lofi-v1-private-assets.json';
  assert.equal(read(file),baseline(file));
  assert.equal(JSON.parse(read(file)).files.length,132);
});
