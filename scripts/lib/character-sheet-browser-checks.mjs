// G8L-211 P1-F: the 角色 overlay (RO BasicInfo "info" button -> WinStats / SkillList) in a real browser. Static dashboard files only.
// The page is fed through the production setCharacter (what the Native push drives); stat and skill clicks must reach the ORIGINAL handlers,
// seen as the POSTs they send. Expected numbers come from DESIGN 3 (P1-F row) / 6.4 and the task acceptance, not from the code under test.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createDashboardFixture} from './dashboard-browser-fixture.mjs';
import {DESKTOP, PHONE, openPage} from './top-bar-browser-checks.mjs';
import '../../ops/ro-stack/dashboard/skill-family.js';
import '../../ops/ro-stack/dashboard/state-delta.js';
const skillTrees = path.resolve(import.meta.dirname, '../../public/ro/data/skill-trees.json');

// A novice with 10 status points and 3 skill points (classId 0 has a skill tree; NV_BASIC is skill id 1).
const CHAR = {charId: 150001, name: 'Aria', classId: 0, baseLevel: 99, jobLevel: 50, statusPoint: 10, skillPoint: 3, str: 5, agi: 5, vit: 5, int: 5, dex: 5, luk: 5};
const skillBaseline = globalThis.StateDelta.createSkillReducer();
skillBaseline.accept({reset: true, rows: [], removed: [], more: true});
const nativeSkills = globalThis.StateDelta.skillModel(skillBaseline.accept({reset: false, rows: [[1, 0, true]], removed: [], more: false})).derived;
const DERIVED = {baseLevel: 99, jobLevel: 50, jobId: 0, hp: 850, maxHp: 1000, sp: 30, maxSp: 120, zeny: 1234567, baseExp: 12345, baseExpMax: 100000, jobExp: 500, jobExpMax: 1000,
  statusPoint: 10, skillPoint: 3, str: 5, agi: 5, vit: 5, int: 5, dex: 5, luk: 5, map: 'prontera', playerX: 150, playerY: 180, weight: 120, maxWeight: 2000,
  ...globalThis.StateDelta.project({skp: 3}, CHAR.charId).derived, ...nativeSkills};

const SUBTABS = [['info', '基本訊息'], ['stats', '能力'], ['skills', '技能']];

export async function characterSheetChecks({transform, shots} = {}) {
  const fixture = await createDashboardFixture(transform), {server, browser} = fixture;
  try {
    const phone = await openPage(browser, server, PHONE);
    const seen = {tree: 0, assets: 0};
    await phone.route(/\/(ro\/.*\.json|api\/ro-assets)$/, route => route.fulfill({status: 200, contentType: 'application/json', body: '{}'})); // asset indexes the login path reads; registered first so the specific routes below win
    await phone.route('**/ro/data/skill-trees.json', route => { seen.tree++; route.fulfill({status: 200, contentType: 'application/json', body: fs.readFileSync(skillTrees)}); });
    await phone.route('**/skill-ui-assets.json', route => { seen.assets++; route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify({skills: {}, emptySlot: {dataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw='}})}); });
    await phone.evaluate(({c, d}) => { lastState = {character: c, derived: d}; setCharacter(c, d); }, {c: CHAR, d: DERIVED});

    const q = (sel, fn = 'e => e') => phone.evaluate(([s, f]) => { const e = document.querySelector(s); return e ? (0, eval)(f)(e) : null; }, [sel, fn]);
    const shown = sel => q(sel, 'e => !e.hidden && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden"');
    const sheet = () => phone.evaluate(() => { const s = document.getElementById('topBarCharacter'); return s && !s.hidden && s.getClientRects().length > 0; });
    const groups = () => phone.evaluate(() => Object.fromEntries([...document.querySelectorAll('#topBarCharacter > [data-subtab-group]')].map(g => [g.dataset.subtabGroup, !g.hidden && g.getClientRects().length > 0])));
    const open = async () => { await phone.click('#topBarAvatar'); assert.equal(await sheet(), true, 'avatar tap opens the 角色 overlay'); };

    // 1. The resident 基本訊息 window is gone; its fields live in the overlay only.
    assert.equal(await phone.evaluate(() => document.querySelector('#game > .window[data-pet-anchor="character-summary"]')), null, 'no resident 基本訊息視窗 under #game');
    assert.doesNotMatch(await phone.evaluate(() => document.getElementById('game').innerText), /基本訊息視窗/, 'the words 基本訊息視窗 are not on the page');
    assert.equal(await shown('#name'), false, 'the character name field is not on screen while the overlay is closed');
    assert.equal(await phone.evaluate(() => document.querySelector('#game .tabs [data-tab="character"], #game .tabs [data-tab="skills"]')), null, 'the bottom tabs no longer carry 能力 / 技能 pages');
    assert.equal(await sheet(), false, 'overlay starts closed');
    assert.equal(await phone.evaluate(() => document.getElementById('topBarAvatar').tagName), 'BUTTON', 'the avatar is a real button');

    // 2. Nothing of the skill tree is requested before the 技能 sub page is first opened (before this change: loaded at login).
    // The login path (loadGameplayModules) is what used to fetch it; run it for real.
    await phone.evaluate(() => loadGameplayModules().catch(() => {}));
    // The evaluate above resolves when the login path has finished; then wait for the page's own network to go idle (an event, not a delay)
    // so a request fired by that path has reached the route handler before the negative assertion.
    await phone.waitForLoadState('networkidle');
    assert.equal(seen.tree, 0, 'skill tree not requested at login');
    await phone.evaluate(({c, d}) => setCharacter(c, d), {c: CHAR, d: DERIVED});
    assert.equal(seen.tree, 0, 'a character push does not request it either');

    // 3. Avatar opens the overlay on three sub pages; the sub page bar is the shared panel-subtabs one.
    await open();
    assert.equal(await phone.evaluate(() => document.getElementById('topBarAvatar').getAttribute('aria-expanded')), 'true');
    const tabs = await phone.evaluate(() => [...document.querySelectorAll('#topBarCharacter [data-subtabs] [data-subtab]')].map(b => [b.dataset.subtab, b.textContent.trim()]));
    assert.deepEqual(tabs, SUBTABS, 'three sub pages: 基本訊息, 能力, 技能');
    assert.deepEqual(await groups(), {info: true, stats: false, skills: false}, 'opens on 基本訊息');
    assert.equal(await q('#name', 'e => e.textContent'), 'Aria');
    assert.equal(await q('#hpText', 'e => e.textContent'), '850 / 1000', 'HP text on the 基本訊息 page');
    assert.equal(await q('#spText', 'e => e.textContent'), '30 / 120');
    assert.equal(await q('#zeny', 'e => e.textContent'), (1234567).toLocaleString());
    assert.match(await q('#location', 'e => e.textContent'), /\(150, 180\)$/, 'location line carries the pushed coordinates');
    assert.equal(seen.tree, 0, 'opening the overlay on 基本訊息 loads no skill data');
    assert.equal(await phone.evaluate(() => ['character', 'skills'].every(id => document.getElementById('topBarCharacter').contains(document.getElementById(id)))), true, '#character and #skills DOM live inside the overlay');
    if (shots) await phone.screenshot({path: path.join(shots, 'phone-393x852-info.png')});

    // 4. 能力 (12/24): ＋ only plans, 套用 starts the original stat command.
    await phone.click('#topBarCharacter [data-subtab="stats"]');
    assert.deepEqual(await groups(), {info: false, stats: true, skills: false}, '能力 page');
    assert.equal(seen.tree, 0, 'still no skill request on the 能力 page');
    assert.equal(await q('#statusPointValue', 'e => e.textContent'), '10');
    const plus = '#stats [data-stat="str"]';
    const hit = await phone.evaluate(() => { const b = document.querySelector('#stats [data-stat="str"]'), r = b.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      return {corners: [[-21, -21], [21, -21], [-21, 21], [21, 21]].every(([dx, dy]) => b.contains(document.elementFromPoint(cx + dx, cy + dy))), reset: document.getElementById('resetStats').getBoundingClientRect().height}; });
    assert.equal(hit.corners, true, 'the Str + answers taps across a 44x44 area');
    assert.ok(hit.reset >= 44, `重置能力值 is >= 44px tall (${hit.reset})`);
    assert.equal(await q(plus, 'e => e.disabled'), false, 'Str + is enabled with 10 points');
    // The command layer needs a live session, which a static page has none of: the original handler is seen through what it writes synchronously
    // (the notice line), not through a POST. Before 套用 the notice line is empty.
    await phone.evaluate(() => { window.__notices = []; for (const id of ['statNotice', 'skillNotice']) new MutationObserver(() => window.__notices.push(document.getElementById(id).textContent)).observe(document.getElementById(id), {childList: true, characterData: true, subtree: true}); });
    await phone.hover(plus); await phone.mouse.down(); await phone.mouse.up();
    assert.match(await q('#statPlanText', 'e => e.textContent'), /^力量 \+1共用 \d+ 點，還沒生效$/, 'a press is only planned');
    await phone.click('#topBarCharacter [data-subtab="info"]'); await phone.click('#topBarCharacter [data-subtab="stats"]');
    assert.equal(await q('#statusPointValue', 'e => e.textContent'), '10', 'leaving 能力 gives the plan up');
    await phone.hover(plus); await phone.mouse.down(); await phone.mouse.up(); await phone.click('#statPlanApply');
    const notices = () => phone.evaluate(() => window.__notices);
    await phone.waitForFunction(() => window.__notices.some(n => n.startsWith('能力配點確認中')), null, {timeout: 20000});
    assert.ok((await notices()).includes('能力配點確認中（1）'), `套用 reached the original stat handler: ${JSON.stringify(await notices())}`);
    assert.equal(await sheet(), true, 'tapping + does not close the overlay (the list re-renders under the pointer)');
    if (shots) await phone.screenshot({path: path.join(shots, 'phone-393x852-stats.png')});

    // 5. 技能: first open loads the tree exactly once; reopening never loads it again; the original skill handler runs.
    await phone.click('#topBarCharacter [data-subtab="skills"]');
    assert.deepEqual(await groups(), {info: false, stats: false, skills: true}, '技能 page');
    await phone.waitForFunction(() => document.querySelector('#skillList [data-skill-id]'), null, {timeout: 20000}).catch(() => {});
    assert.equal(await phone.evaluate(() => Boolean(document.querySelector('#skillList [data-skill-id]'))), true, 'the first open of 技能 loads and draws the tree');
    assert.equal(seen.tree, 1, 'skill tree requested exactly once, at the first open of 技能');
    await phone.click('#topBarCharacter [data-subtab="info"]');
    await phone.click('#topBarCharacter [data-subtab="skills"]');
    assert.equal(seen.tree, 1, 'switching back to 技能 does not request it again');
    const skillBtn = '#skillList [data-skill-id]:not([disabled])';
    await phone.waitForSelector(skillBtn, {state: 'attached', timeout: 20000});
    if (shots) await phone.screenshot({path: path.join(shots, 'phone-393x852-skills.png')});
    await phone.evaluate(sel => document.querySelector(sel).click(), skillBtn);
    await phone.waitForFunction(() => window.__notices.includes('技能配點確認中'), null, {timeout: 20000});
    assert.equal(await sheet(), true, 'a skill tap (list re-render) does not close the overlay');

    // 6. Esc / tap outside close; taps inside never do. Focus returns to the avatar after Esc.
    await phone.keyboard.press('Escape');
    assert.equal(await sheet(), false, 'Esc closes');
    assert.equal(await phone.evaluate(() => document.activeElement?.id), 'topBarAvatar', 'focus returns to the avatar');
    assert.equal(await phone.evaluate(() => document.getElementById('topBarAvatar').getAttribute('aria-expanded')), 'false');
    await open();
    await phone.click('#topBarCharacter [data-subtab="stats"]');
    assert.equal(await sheet(), true, 'a tap inside keeps it open');
    await phone.mouse.click(196, 820);
    assert.equal(await sheet(), false, 'a tap outside (on the page) closes');
    await open();
    await phone.click('#topBarAvatar');
    assert.equal(await sheet(), false, 'the avatar toggles it closed');

    // 7. One overlay at a time (RO: BasicInfo opens one window): 更多 and 角色 replace each other.
    await open();
    await phone.click('#topBarMore');
    assert.deepEqual([await sheet(), await shown('#topBarMenu')], [false, true], 'opening 更多 closes 角色');
    await phone.click('#topBarAvatar');
    assert.deepEqual([await sheet(), await shown('#topBarMenu')], [true, false], 'opening 角色 closes 更多');
    await phone.keyboard.press('Escape');

    // 7b. Leaving the game screen (logout / back to character select) takes an open overlay with it, and the page stops watching it as the inventory page.
    await open();
    await phone.evaluate(() => show(document.getElementById('game'), false));
    assert.equal(await phone.evaluate(() => characterSheetOpen), false, 'the page knows it is closed');
    await phone.evaluate(() => show(document.getElementById('game'), true));

    // 8. Phone geometry (DESIGN 6.4): flush left/right, every tap target >= 44px, on screen under the bar, long pages scroll inside.
    await open();
    await phone.evaluate(() => Promise.all(document.getElementById('topBarCharacter').getAnimations().map(a => a.finished.catch(() => null)))); // the sheet grows out of the avatar; measure it at rest
    const geo = await phone.evaluate(() => {
      const s = document.getElementById('topBarCharacter'), r = s.getBoundingClientRect(), cs = getComputedStyle(s);
      const targets = [...s.querySelectorAll('[data-subtabs] [data-subtab]')].map(b => { const t = b.getBoundingClientRect(); return [t.width, t.height]; });
      return {left: r.left, right: innerWidth - r.right, top: r.top, bottom: innerHeight - r.bottom, overflowY: cs.overflowY, barBottom: document.getElementById('topBarAvatar').getBoundingClientRect().bottom, targets};
    });
    assert.ok(Math.abs(geo.left - 4) <= 0.5 && Math.abs(geo.right - 4) <= 0.5, `flush to both sides (max(4px, inset)): ${geo.left} / ${geo.right}`);
    assert.ok(geo.top >= geo.barBottom - 0.5, `starts below the avatar: ${geo.top} vs ${geo.barBottom}`);
    assert.ok(geo.bottom >= 8 - 0.5, `stays inside the screen with room for the home bar: ${geo.bottom}`);
    assert.equal(geo.overflowY, 'auto', 'scrolls inside itself');
    assert.ok(geo.targets.length === 3 && geo.targets.every(([w, h]) => w >= 44 && h >= 44), `sub page buttons are >= 44x44: ${JSON.stringify(geo.targets)}`);
    await (await phone.context().newCDPSession(phone)).send('Emulation.setSafeAreaInsetsOverride', {insets: {top: 0, bottom: 0, left: 20, right: 30}});
    const side = await phone.evaluate(() => { const r = document.getElementById('topBarCharacter').getBoundingClientRect(); return {left: r.left, right: innerWidth - r.right}; });
    assert.ok(side.left >= 20 - 0.5 && side.right >= 30 - 0.5, `side insets respected: ${JSON.stringify(side)}`);

    // 8b. 技能 (12/24): the grid alone until a skill is tapped; the text closes again on the same skill or beside it; no table of levels; a long job
    // (騎士) never lies on the bottom keys; what is at its top level says no level, and once all are, points, reset and keys are gone.
    const knight = JSON.parse(fs.readFileSync(skillTrees)).jobs, rows = [0, 1, 7].flatMap(id => knight[id]?.skills ?? []), all = [...new Map([...rows, ...knight[7].skills].map(row => [row.id, row])).values()];
    const skillsPage = (level, points) => phone.evaluate(({c, d}) => { lastState = {character: c, derived: d}; setCharacter(c, d); }, {c: {...CHAR, classId: 7, skillPoint: points},
      d: {...DERIVED, jobId: 7, skillPoint: points, skills: all.map(row => ({id: row.id, level: level(row), up: points > 0 && level(row) < row.maxLevel}))}});
    const tap = async handle => { assert.equal(await shown('#topBarCharacter'), true, `the sheet is still open when ${handle} is tapped`); await phone.click(`#skillList [data-skill-handle="${handle}"] .skill-tree-icon-button`); }, card = () => shown('#skillList .cs-detail'), cardText = () => q('#skillList .cs-detail', 'e => e.innerText');
    const partly = row => ({SM_BASH: 6, SM_PROVOKE: 3, SM_ENDURE: 0, SM_MAGNUM: 0})[row.handle] ?? row.maxLevel;
    await skillsPage(partly, 2);
    await phone.click('#topBarCharacter [data-subtab="skills"]');
    assert.equal(await card(), false, 'no text before a skill is tapped');
    await tap('SM_BASH');
    assert.match(await cardText(), /效果　ATK 280%・命中 \+30%・消耗 SP 15/, 'the figures of the level the character has');
    assert.match(await cardText(), /6／10/); assert.doesNotMatch(await cardText(), /ATK 1[36]0%|要先學/, 'no other level, no requirement that is met');
    assert.equal(await q('#skillDetailAdd', 'e => e.disabled'), false, 'a skill that can go up has its key');
    await tap('SM_BASH');
    assert.equal(await card(), false, 'the same skill again closes it');
    await tap('SM_ENDURE');
    assert.match(await cardText(), /滿級效果　持續時間37秒・MDEF\+10[^]*要先學 挑釁 5 級（現在 3 級）/, 'not learned yet: the top level, and what is missing');
    await tap('SM_MAGNUM');
    assert.doesNotMatch(await cardText(), /要先學/, 'what it needs is there (狂擊 5 級): not mentioned');
    await phone.click('#skillPoints');
    assert.equal(await card(), false, 'a tap beside the skills closes it');
    await tap('KN_TWOHANDQUICKEN');
    assert.doesNotMatch(await cardText(), /／|升 1 級/, 'at its top level: no level, no key');
    for (const [width, height] of [[393, 852], [375, 667], [320, 568]]) {
      await phone.setViewportSize({width, height});
      if (await card()) await phone.click('#skillList .skill-tree-section > h3');
      const gap = () => phone.evaluate(() => document.querySelector('#game > .tabs').getBoundingClientRect().top - document.getElementById('topBarCharacter').getBoundingClientRect().bottom);
      assert.ok(await gap() >= 7.5, `${width}x${height}: the sheet stops above the bottom keys (${await gap()})`);
      await tap('KN_BRANDISHSPEAR');
      const seen = await phone.evaluate(() => { const box = s => document.querySelector(s).getBoundingClientRect(), grid = box('#skillList .skill-tree-sections'), node = box('#skillList .is-selected .skill-tree-icon-button'), card = box('#skillList .cs-detail'), sheet = box('#topBarCharacter');
        return {node: node.top >= grid.top - 1 && node.bottom <= grid.bottom + 1, card: card.bottom <= sheet.bottom && card.top >= grid.bottom - 1, lines: document.querySelector('.cs-read > p').clientHeight / parseFloat(getComputedStyle(document.querySelector('.cs-read > p')).lineHeight)}; });
      assert.ok(await gap() >= 7.5 && seen.node && seen.card && seen.lines <= 4.1, `${width}x${height}: skill and text both in sight, four lines (${JSON.stringify(seen)})`);
    }
    await phone.click('#skillList .cs-more');
    assert.deepEqual([await q('.cs-read > p', 'e => e.scrollHeight <= e.clientHeight + 1'), await shown('.cs-more')], [true, null], '看全文 shows all of it');
    // An open text on a short phone hides points and reset by itself, so they are looked at with the text closed: there while a skill can go up, gone at the top.
    await phone.setViewportSize({width: 393, height: 852});
    if (await card()) await phone.click('#skillList .skill-tree-section > h3');
    const points = async () => [await card(), await shown('#skillPoints'), await shown('#resetSkills'), await shown('#skillResetState')];
    assert.deepEqual(await points(), [false, true, true, true], 'no text open: points and reset are in sight while a skill can go up');
    await skillsPage(row => row.maxLevel, 4);
    assert.deepEqual(await points(), [false, false, false, false], 'every skill at its top: nothing about points or reset');
    await tap('SM_BASH');
    assert.deepEqual([await shown('#skillDetailAdd'), await phone.evaluate(() => [...document.querySelectorAll('#skillList .skill-tree-rank, #skillList .skill-tree-add:not(:disabled)')].length)], [null, 0], 'nor about levels, in the text and on the tiles');
    await phone.keyboard.press('Escape');
    assert.deepEqual(phone.errors, [], 'no page errors on the phone');
    await phone.close();

    // 9. Desktop 1440x900: inside the 980px column, fully on screen; one screenshot.
    const desk = await openPage(browser, server, DESKTOP);
    await desk.evaluate(({c, d}) => { lastState = {character: c, derived: d}; setCharacter(c, d); }, {c: CHAR, d: DERIVED});
    await desk.click('#topBarAvatar');
    await desk.click('#topBarCharacter [data-subtab="stats"]');
    const dm = await desk.evaluate(() => { const r = document.getElementById('topBarCharacter').getBoundingClientRect(); return {left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight, shown: r.width > 0}; });
    assert.ok(dm.shown && dm.left >= 230 - 0.5 && dm.right <= 1210 + 0.5 && dm.bottom <= dm.vh, `desktop overlay inside the column and on screen: ${JSON.stringify(dm)}`);
    if (shots) await desk.screenshot({path: path.join(shots, 'desktop-1440x900-stats.png')});
    assert.deepEqual(desk.errors, [], 'no page errors on the desktop');
    await desk.close();

    // 10. Native field-first: the original skill handler starts the command, then its field delta redraws
    // the list before this same click bubbles to the document. No command receipt supplies these values.
    const fieldFirst = await openPage(browser, server, PHONE);
    await fieldFirst.route(/\/(ro\/.*\.json|api\/ro-assets)$/, route => route.fulfill({status: 200, contentType: 'application/json', body: '{}'}));
    await fieldFirst.route('**/ro/data/skill-trees.json', route => route.fulfill({status: 200, contentType: 'application/json', body: fs.readFileSync(skillTrees)}));
    await fieldFirst.route('**/skill-ui-assets.json', route => route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify({skills: {}, emptySlot: {dataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw='}})}));
    await fieldFirst.evaluate(({c, d}) => { lastState = {character: c, derived: d}; setCharacter(c, d); }, {c: CHAR, d: DERIVED});
    await fieldFirst.click('#topBarAvatar');
    await fieldFirst.click('#topBarCharacter [data-subtab="skills"]');
    await fieldFirst.waitForSelector('#skillList .skill-tree-node [data-skill-id="1"]', {state: 'attached', timeout: 20000});
    // Opening the sheet changes observation scope; Native's baseline belongs to that new scope.
    await fieldFirst.evaluate(() => stateDeltaClient.handle('full', {cid: 150001, epoch: 'sheet-field-first', seq: 1,
      f: {skp: 3, sk: {reset: true, rows: [[1, 0, true]], removed: [], more: false}}}));
    await fieldFirst.waitForSelector('#skillList [data-skill-id="1"]:not([disabled])', {state: 'attached', timeout: 20000});
    const fieldClick = await fieldFirst.evaluate(() => {
      const list = document.getElementById('skillList'), target = list.querySelector('[data-skill-id="1"]:not([disabled])');
      let pushed = null, bubbledDisconnected = false, level, points;
      list.addEventListener('click', () => {
        const notice = document.getElementById('skillNotice').textContent;
        const applied = stateDeltaClient.handle('delta', {cid: 150001, epoch: 'sheet-field-first', seq: 2,
          f: {skp: 2, sk: {reset: false, rows: [[1, 1, true]], removed: [], more: false}}});
        pushed = {notice, applied, disconnected: !target.isConnected, failed: pushApplyFailed};
        level = list.querySelector('[data-skill-id="1"]').closest('.skill-tree-node').querySelector('.skill-tree-level').textContent;
        points = document.getElementById('skillPoints').textContent;
      }, {once: true});
      document.addEventListener('click', event => {
        if (event.target === target) bubbledDisconnected = !event.target.isConnected;
      }, {once: true});
      target.click();
      return {pushed, bubbledDisconnected, level, points, open: !document.getElementById('topBarCharacter').hidden};
    });
    assert.deepEqual(fieldClick.pushed, {notice: '技能配點確認中', applied: 'applied', disconnected: true, failed: false}, 'the original skill handler precedes a synchronous Native field-first redraw');
    assert.equal(fieldClick.bubbledDisconnected, true, 'the original click reaches the document after its target was removed');
    assert.deepEqual([fieldClick.level, fieldClick.points], ['1', '剩餘技能點 2'], 'Native fields alone supply the new skill level and remaining points');
    assert.equal(fieldClick.open, true, 'Native field-first rerender removes the click target but the overlay stays open');
    assert.deepEqual(fieldFirst.errors, [], 'no page errors in the Native field-first case');
    await fieldFirst.close();
  } catch (error) { fixture.report(error); throw error; }
  finally { await fixture.close(); }
}
