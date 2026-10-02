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
  // The login card (Google / Discord sign-in, closed password registration),
  // character creation, select states and the release dialog were re-authorised
  // by the user on 2026-10-02 (CI-824); the auth controls before them stay frozen.
  const auth=s=>{const a=s.slice(s.indexOf('    <section id="auth"'),s.indexOf('    <main id="game"'));return a.slice(0,a.indexOf('<form id="loginForm"'));};
  assert.equal(auth(html),auth(baseline(web+'index.html')));
  for(const f of ['ro-ui-kit.css','styles.css','login-ambient.js'])assert.equal(read(web+f),baseline(web+f),f);
  assert.match(html,/ro-ui-kit.css\?v=r017-select-shadow/);
});
test('character creation uses the approved glass card with a required aspiration',()=>{
  const form=html.slice(html.indexOf('<form id="characterForm"'),html.indexOf('</form>',html.indexOf('<form id="characterForm"')));
  assert.match(form,/class="auth-card ro-create-card hidden"/);
  assert.match(html,/character-create-glass\.css\?v=create-glass-v1/);
  assert.equal((form.match(/name="targetJob"/g)??[]).length,10);
  assert.doesNotMatch(form,/name="targetJob"[^>]*checked/);
  assert.match(form,/id="createBack"/);
  assert.match(form,/id="createSubmit"/);
});
test('login offers Google and Discord sign-in and no password registration',()=>{
  const login=html.slice(html.indexOf('<form id="loginForm"'),html.indexOf('</form>',html.indexOf('<form id="loginForm"')));
  assert.match(login,/id="googleLoginButton"/);
  assert.match(login,/id="discordLoginButton"/);
  assert.match(login,/首次登入自動建立帳號/);
  assert.doesNotMatch(login,/登入／建立帳號|首次登入即建立帳號/);
  assert.match(html,/id="googleLinkButton"/);
  assert.match(html,/同時綁定 Google 與 Discord/);
});
test('character select offers the empty slot, creation and voluntary release',()=>{
  const start=html.indexOf('id="characterSelectForm"');
  const select=html.slice(start,html.indexOf('    <main id="game"'));
  for(const id of ['emptyCharacterSlot','selectCreate','selectRelease','selectEnter','selectLogout','characterReleaseDialog','characterReleasePassword','characterReleaseConfirm','characterReleaseCancel'])assert.match(select,new RegExp('id="'+id+'"'));
  assert.match(select,/成為自由居民/);
  assert.match(select,/永遠無法重新取得控制權/);
  assert.match(select,/type="password"/);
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
  assert.equal(nav(html),nav(baseline(web+'index.html')));
  assert.equal([...nav(html).matchAll(/data-tab=/g)].length,12);
});
test('private Lo-fi record remains the same 132 files',()=>{
  const file='docs/project-control/login-background-lofi-v1-private-assets.json';
  assert.equal(read(file),baseline(file));
  assert.equal(JSON.parse(read(file)).files.length,132);
});
