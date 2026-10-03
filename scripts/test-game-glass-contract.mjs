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
  assert.equal(auth(html),auth(baseline(web+'index.html')));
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
  for(const f of ['game-glass.css','mobile-nav.css','game-background.css','compact-bar.css','mobile-nav.js','game-background.js'])assert.ok(html.includes('/'+f+'?v=glass-v1'));
  assert.ok(html.indexOf('/game-glass.css')>html.indexOf('/service-entry.css'));
});
test('game navigation preserves all twelve canonical destinations',()=>{
  const nav=s=>s.match(/<nav class="tabs">([\s\S]*?)<\/nav>/)[1];
  // G8L-108: the Quest slot is renamed World Tree; every G95 destination keeps its slot.
  assert.equal(nav(html),nav(baseline(web+'index.html')).replace('data-tab="quests">任務<','data-tab="quests">世界樹<'));
  assert.equal([...nav(html).matchAll(/data-tab=/g)].length,12);
});
test('private Lo-fi record remains the same 132 files',()=>{
  const file='docs/project-control/login-background-lofi-v1-private-assets.json';
  assert.equal(read(file),baseline(file));
  assert.equal(JSON.parse(read(file)).files.length,132);
});
