import {dashboardAssetUrl} from './lib/dashboard-asset-version-test.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readDashboardTestFile as readFileSync } from './lib/dashboard-asset-version-test.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const root=new URL('../',import.meta.url);
const read=p=>readFileSync(new URL(p,root),'utf8').replace(/\r\n/g,'\n');
const baseline=(p,ref='86430f46d8ca3623af22688beeccb2277c2cf7f5')=>execFileSync('git',['show',`${ref}:${p}`],{cwd:root,encoding:'utf8',maxBuffer:8*1024*1024}).replace(/\r\n/g,'\n');
const web='ops/ro-stack/dashboard/';
const html=read(web+'index.html');
test('protected login, character select, r017 shadow and shared styles are unchanged',()=>{
  // The login card (Google / Discord sign-in, closed password registration),
  // character creation, select states and the release dialog were re-authorised
  // by the user on 2026-10-02 (CI-824); the auth controls before them stay frozen.
  const auth=s=>{const a=s.slice(s.indexOf('    <section id="auth"'),s.indexOf('    <main id="game"'));return a.slice(0,a.indexOf('<form id="loginForm"'));};
  assert.equal(auth(html),auth(baseline(web+'index.html')));
  // G8L-108 (PC: REMOVE_FIRST_JOB_INTENT_FROM_CHARACTER_CREATE): no first-job intent on the create card.
  assert.doesNotMatch(html.slice(html.indexOf('<form id="characterForm"'),html.indexOf('    <main id="game"')),/ro-create-jobs|create-job|name="targetJob"|一轉志願/);
  // G8L-293: ro-ui-kit.css moved from 86430f46 only through five merged cards, so it is pinned by content like styles.css (sha256, CRLF -> LF):
  // d1389d300 (#696, +9) and 05282e0df (#699, +5) select-screen paper doll scaling; abfe4ce3a (-261) skill board and 73022d31f (-246)
  // item/equipment page moved to the glass sheets; 96733a974 (+2/-2) job level no longer shown. Any later edit still fails.
  const RO_UI_KIT_CSS_SHA256='4f61bb1e0752213a17f3b1c528e161cbbaccb708379b508e290fa9cc12933937';
  assert.equal(createHash('sha256').update(read(web+'ro-ui-kit.css')).digest('hex'),RO_UI_KIT_CSS_SHA256,'ro-ui-kit.css');
  // G8L-268: styles.css and login-ambient.js moved from 86430f46 only through merged official cards, so they are
  // re-pinned to main 3548b590 (PR #159). styles.css: G8L-201 (#116), G8L-245 (#136), G8L-244 (#139),
  // G8L-117 (#156), G8L-267 (#159). login-ambient.js: G8L-259 (#154, 68675e76). Any later edit still fails.
  // G8L-270 (PR #163): the ref moves to eb3d476d, which only removes the .canary-* rules from styles.css (-27 lines).
  // G8L-211 CI recovery (ISSUES I-20): styles.css moved from eb3d476d only through two merged G8L-211 cards, so it is
  // re-pinned to 715af323b: 095a75d56 (#211, +26 lines: .connection-lock push-drop overlay) and 715af323b (C-1, +14 lines:
  // #worldMapOverlay[data-travel-waiting] pending-travel layout). login-ambient.js is unchanged since eb3d476d.
  // G8L-211 P4 W-c + F052 RETIRE merge: two merged cards each removed a block from styles.css. W-c (f8e1889a5) removed the
  // retired quest UI rules (-401 lines: hidden task log, job-quest stage, mission interaction stage); F052 RETIRE G-d
  // (c99ee2b9c) removed the .skill-automation* rules (-46 lines). No existing commit has both removals, so the ref moves to
  // the merge commit eaceab47d of origin/main into the W-c branch; git diff shows styles.css is exactly c99ee2b9c minus the
  // 401 W-c lines and f8e1889a5 minus the 46 F052 lines, nothing else. login-ambient.js is unchanged.
  // G8L-211 QA G6b r2: 743b696b1 only reserves the hunt notice line and removes the two empty-hide rules.
  // Re-pin styles.css to that product-only commit; keep login-ambient.js at its existing baseline.
  // G8L-293: login-ambient.js moved from eaceab47d only through c00bc9e1c (release the background canvas) and 2697a9968 (login page glass),
  // +6/-1 in all; pinned by content too. Any later edit still fails.
  const LOGIN_AMBIENT_JS_SHA256='4eed68b867aca7269c2e7ddf6c3c1358b71fd3d6690de1fe5c88aebf4c910199';
  assert.equal(createHash('sha256').update(read(web+'login-ambient.js')).digest('hex'),LOGIN_AMBIENT_JS_SHA256,'login-ambient.js');
  // G8L-211 P1-C: styles.css is pinned by content, not by a branch commit that squash-merge makes unreachable in CI (#470).
  // STYLES_CSS_SHA256 is the sha256 of the whole file with CRLF normalised to LF. It equals 743b696b1 (the previous pin,
  // 96d9b30a...) minus exactly one block: the retired <=650px fixed bottom-bar rule, ".tabs { position: fixed; left: 0;
  // right: 0; bottom: 0; margin: 0; padding: 5px 4px; background: #d9dedb; z-index: 10; }" (10 lines, formerly styles.css:1562-1571).
  // G8L-211 P1-G (D31 rule-authorised): values only, nothing else in styles.css moved. Lines are P1-C head 34b5f23ed numbers:
  //   :5 root background #2d4926 -> #1e1238 (status-bar colour, DESIGN 6.2); :13-15 body green gradient removed (body rule :10-16 keeps margin/min-height);
  //   :25 .desktop gap 8px -> var(--card-gap); :997 .panel.active gap 8px -> var(--card-gap);
  //   :1529 (<=650px) .desktop padding 5px 4px 76px -> 5px var(--edge-x-right) var(--bottom-reserve) var(--edge-x);
  //   :1855 and :1862 (<=650px pet layer / reaction bubble) bottom calc(94px + inset) -> var(--bottom-reserve);
  //   :4666 (<=650px) .desktop padding-bottom calc(92px + inset) -> var(--bottom-reserve).
  // Any other edit to styles.css still fails here.
  // G8L-211 lobby full-bleed (PR #584, user request 2026-11-05): only safe-area-inset-top rules added; nothing else moved.
  //   :2595 (#worldMapOverlay) padding 16px -> max(16px, env(safe-area-inset-top)) 16px 16px (1 line changed);
  //   :5077-5081 (+5 lines at end of file: 1 blank, 2 comment, 2 rules: .auth-audio and .auth-server-status top += env(safe-area-inset-top)).
  //   Total diff vs origin/main: +6/-1.
  // G8L-211 iPhone home-screen bottom gap (user report 2026-11-06): end of file only, +5 lines (1 blank, 3 comment, 1 rule: html min-height); nothing else moved.
  // G8L-293: re-pinned from 1dec9471 (2c13415fd, #590) after merged cards only: f18aa019d +22 film R5, 60b603e4a +18 arrival film,
  // 44875d8e8 +58 / 894fc062e +1 graphics levels, 3826a6192 +4 Zeny drop, abfe4ce3a -376 skill board, 9f89f9c15 +1/-1 settings,
  // 96733a974 +2/-1 job level, 73022d31f -85 item/equipment page, 266141a08 = 1b461c524 +14/-615 rainbow bridge.
  const STYLES_CSS_SHA256='ebffffeff4759bfb4c1e88f662d8d58868e3a4be88c0265605c45c87a7dc36c8';
  assert.equal(createHash('sha256').update(read(web+'styles.css')).digest('hex'),STYLES_CSS_SHA256,'styles.css');
  assert.ok(html.includes(dashboardAssetUrl('ro-ui-kit.css')+'"'));
});
test('character creation uses the approved glass card without a first-job aspiration (G8L-108)',()=>{
  const form=html.slice(html.indexOf('<form id="characterForm"'),html.indexOf('</form>',html.indexOf('<form id="characterForm"')));
  assert.match(form,/class="auth-card ro-create-card hidden"/);
  assert.ok(html.includes(dashboardAssetUrl('character-create-glass.css')+'"'));
  assert.equal((form.match(/name="targetJob"/g)??[]).length,0);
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
test('floor loader and obsolete top markup are replaced structurally',()=>{
  assert.doesNotMatch(html,/ro-floor-theme|roFloorTheme|id="accountName"/);
  assert.match(html,/class="top-bar-actions"/); // G8L-211 P1-A (D31): the status cluster became the top bar actions
  assert.match(html,/class="game-background-settings"/);
  for(const f of ['game-background.css','top-bar.css','game-background.js'] /* G8L-211 P1-A (D31): compact-bar.css retired */)assert.ok(html.includes(dashboardAssetUrl(f)+'"'));
  // G8L-211 controller D31: cache identities follow the actual asset bytes.
  assert.ok(html.includes(dashboardAssetUrl('game-glass.css')+'"'));
  assert.ok(html.includes(dashboardAssetUrl('mobile-nav.js')+'"')); assert.ok(html.includes(dashboardAssetUrl('mobile-nav.css')+'"'));
  assert.ok(!/mobile-nav\.(js|css)\?v=glass-v1/.test(html));
  assert.ok(html.indexOf('/game-glass.css')>html.indexOf('/service-entry.css'));
});
// G8L-108 product IA supersedes the G95 twelve-destination nav: World Tree is the single
// player-facing service entry, so Merchant/Refine/Kafra leave the top navigation.
// G8L-112 (PR #83) later added the Mail tab between Rankings and System. Since the G8L-112 mail fix it opens
// the standalone in-page mail panel (#mailPanel), never the auction page.
test('game navigation is the five lobby bar keys then the remaining G8L-108 destinations plus G8L-112 mail, World Tree in the Quest slot (ability/skills live in the P1-F character sheet)',()=>{
  const nav=s=>s.match(/<nav class="tabs">([\s\S]*?)<\/nav>/)[1];
  const tabs=[...nav(html).matchAll(/data-tab="([^"]+)">([^<]+)</g)].map(m=>[m[1],m[2]]);
  assert.deepEqual(tabs,[['hunt','冒險'],['quests','世界樹'],['lobby','大廳'],['equipment','裝備'],['inventory','道具'],
    ['mapInfo','地圖情報'],['rankings','排行榜'],['mail','郵件']]); // 系統 moved into the 更多 menu (G8L-211 P1-B)
  assert.match(html,/<section id="mail" class="panel">[\s\S]*?id="mailPanel"/,'mail tab is an in-page panel');
  assert.ok(!html.includes('id="mailOpen"'),'no auction redirect button in the mail panel');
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
