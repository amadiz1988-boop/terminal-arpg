// G8L-211 大廳背後（g211-fps-covered 第 1 項）：眼睛全螢幕蓋住時，推送與戰鬥紀錄只收資料、記欠畫；離開全螢幕分幾格補完。
// 真的頁面收同一串東西兩次，一次從沒蓋住過、一次中間蓋住：離開後整個 #game 逐項相同，蓋住期間資料、去重編號、音效、擊殺特效照舊當下，看不到的大廳一個字都沒動。
// 斷線重連、換角色、換地圖、打字中都在那一串裡。每個判斷有一個故意改壞，必須紅。
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { closeSharedBrowser, openSightPage } from './lib/odin-sight-browser.mjs';

after(closeSharedBrowser);
const TIMEOUT = { timeout: 240000 };

const SHOT = () => {
  globalThis.__frames = async n => { for (let i = 0; i < n; i++) await new Promise(r => requestAnimationFrame(r)); };
  globalThis.__calm = async () => { // 欠的還完、整頁不再變（連兩次一樣）才算數：不靠固定毫秒
    while (hallDraws.size && !hallHidden()) await __frames(1); let last = ''; for (let same = 0; same < 2;) { await new Promise(r => setTimeout(r, 250)); await __frames(2); const now = __shot(); same = now === last ? same + 1 : 0; last = now; } return last;
  };
  globalThis.__shot = () => { // 只拿掉和時間、亂數、夾具缺圖有關的；其餘（含血條寬度）逐字比
    const g = document.querySelector('#game').cloneNode(true), bars = ['hpBar', 'spBar', 'baseBar'].map(k => `${k} ${document.getElementById(k).style.width}`).join('｜');
    for (const n of g.querySelectorAll('gm-n, gm-d, canvas, .gm-flow, #mapFreshness, #duration, #logLatency, #logPing, #odinEyeToggle, #damageFloatLayer, .odin-eye-layer, .odin-eye-damage, .odin-fs-bar, .odin-minimap')) n.replaceChildren();
    for (const n of g.querySelectorAll('*')) for (const a of ['style', 'src', 'title', 'width', 'height', 'data-gm-live', 'data-gm-text', 'data-media-ending', 'data-media-state', 'data-damage-fallback', 'data-asset-status', 'data-wall', 'data-level', 'aria-hidden', 'hidden']) if (a !== 'title' || n.id === 'mapFreshness' || n.id === 'logLatency') n.removeAttribute(a);
    for (const a of ['data-background-mode', 'data-fallback-reason', 'title']) g.querySelector('#minimap').removeAttribute(a); // 小地圖捲在畫面外就不畫，記號看當時在不在畫面上
    return bars + '\n' + g.innerHTML.replace(/\d{1,2}:\d{2}:\d{2}/g, '時刻').replace(/ (?:data-media-[a-z]+|preload|fetchpriority)="[^"]*"/g, '').replace(/></g, '>\n<'); // 這三種屬性：過場影片閒下來才預載（heimdall-media.mjs），早晚看機器忙不忙
  };
};
// 在頁面裡跑：cover＝中間那段蓋不蓋；change＝那段裡換不換角色。回傳每個檢查點看到的東西。
async function play([cover, change]) {
  const frames = __frames;
  const game = document.querySelector('#game'), html = document.documentElement, log = document.querySelector('#log'), cid = Number(lastState.character.charId), out = {}, sounds = [];
  const was = playCombatSound; playCombatSound = (...a) => { sounds.push(a[0]); return was(...a); };
  hallSeen = (await import('/lobby-stage.mjs')).sceneryCovered; // 正式頁在舞台載好時接上（app.js loadOdinRblStage）；這個夾具沒有舞台
  if (inventoryLoading) setInventoryLoading(false);
  const seed = lastState.inventory[0] ?? { inventoryIndex: 1, itemId: 909, amount: 1, equipMask: 0, category: 'etc' };
  const item = (i, more) => ({ ...seed, itemKey: `k${i}`, inventoryIndex: 100 + i, binId: 5000 + i, itemId: [1201, 909, 501, 4001][i % 4], category: ['equipment', 'etc', 'use', 'card'][i % 4], amount: 1 + i % 7, equipped: false, ...more });
  const gear = [[2, 'rightHand'], [16, 'armor'], [4, 'garment']].map(([bit, slot], i) => ({ itemId: 1201 + i, equipMask: bit, equipTarget: bit, amount: 1, refine: 4, name: `裝備 ${i}`, itemKey: `k${i * 4}`, slot }));
  const push = body => applyPushed({ partial: true, ...body, character: { charId: Number(lastState.character.charId), ...body.character } });
  const id = '01234567-89ab-cdef-0123-456789abcdef', hit = (c, line = `攻擊 波利 (${c}) 造成 ${c} 傷害`, more) => ({ kind: 'event', timed: true, historical: false, segments: 1, row: { cursor: String(c), charId: Number(lastState.character.charId), eventId: `${id}:${c}`, id: `combat:${id}:${c}`,
    at: '2026-12-23T12:00:00Z', occurredAt: '2026-12-23T12:00:00.000Z', line, map: lastState.derived.map, executionEpoch: '3', replay: false, ...more } });
  push({ inventory: Array.from({ length: 24 }, (_, i) => item(i)), equipment: gear, kills: 3, baseExpGained: 5, jobExpGained: 6, derived: { hp: 90, maxHp: 100, sp: 10, maxSp: 20, str: 5, agi: 6, vit: 7, int: 8, dex: 9, luk: 10, strBonus: 1, statusPoint: 12, attack: 30, attackBonus: 2, def: 3, defBonus: 1, zeny: 100, playerX: 170, playerY: 375, map: 'prt_fild08', baseLevel: 10, jobLevel: 5 } });
  renderNativeCombatBatch([1, 2, 3].map(c => hit(c))); await __calm();

  // ---- 蓋住 ----
  if (cover) { html.classList.add('odin-fs'); pageCovered(); }
  await frames(3);
  const hall = [...game.querySelectorAll('#name, #hpText, #location, #kills, #stats, #derivedStats, #inventoryList, #equipmentInventoryList, .equip-slot, #lootSummary, #services, #supplyStage, #grindTargetSummary, #mapPosition, #mapMonsterCount, #log')], touched = new Set();
  const eyes = new MutationObserver(list => { for (const r of list) for (const n of hall) if (n === r.target || n.contains(r.target)) touched.add(n.id || n.className); });
  sounds.length = 0;
  const beams = odinDamageView.field().beams.map(b => b.kick);
  renderNativeCombatBatch([hit(4)]); // 蓋住後的第一批：舊的列搬去收著（一次）
  await frames(1); eyes.observe(game, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['style'] });
  push({ kills: 4, derived: { hp: 55, playerX: 171, str: 6, statusPoint: 10, attack: 33 }, inventory: Array.from({ length: 24 }, (_, i) => item(i, i === 2 ? { amount: 99 } : {})), equipment: gear.slice(1) });
  renderNativeCombatBatch([hit(6), hit(5, '擊倒 波利 (5)')]); renderNativeCombatBatch([hit(6), hit(2)]); // 晚到、重複
  renderNativeCombatBatch([{ kind: 'missing', cursor: '6', replay: false, unexplained: false, mergeKey: 'm', count: 3, why: ['SLOW_VIEWER'], line: '略過 3 筆' }, hit(8)]);
  renderNativeCombatBatch([{ kind: 'missing', replay: false, unexplained: false, mergeKey: 'm', count: 2, why: ['SLOW_VIEWER'], line: '略過 2 筆' }]); renderNativeCombatBatch([{ kind: 'missing', replay: false, unexplained: false, mergeKey: 'm', count: 4, why: ['SLOW_VIEWER'], line: '略過 4 筆' }]);
  renderEventDelta(['Base Level Up!'], false); await frames(2);
  push({ derived: { map: 'prontera', playerX: 150, playerY: 150 }, character: { map: 'prontera' } }); renderEventDelta(['Base Level Up!'], false); await frames(2); // 換地圖：換圖那一列、之後的列屬於新地圖
  renderNativeCombatBatch([hit(9)]); await frames(1);
  const sound = sounds.length, kicked = odinDamageView.field().beams.some((b, i) => b.kick !== beams[i]);
  out.now = { hp: lastState.derived.hp, bag: inventoryItems.find(x => x.itemKey === 'k2').amount, map: nativeLogMap, live: [minimapLive.map, minimapLive.playerX], ids: nativeCombatEventIds.size, cursor: nativeCombatEventId, sound, kicked };
  const chat = document.querySelector('#chatInput'); chat?.focus(); push({ inventory: Array.from({ length: 9 }, (_, i) => item(i)) }); chat?.blur(); push({ derived: { hp: 60, sp: 3 } }); // 打字中不重畫背包，打完字補上
  await frames(2); eyes.disconnect(); out.touched = [...touched]; out.rowsOnPage = log.children.length;
  // 斷線重連：背包鎖住、清空，新的整包回來
  setInventoryLoading(true); push({ kills: 7, inventory: Array.from({ length: 12 }, (_, i) => item(i)), derived: { hp: 41 } }); setInventoryLoading(false); await frames(1);
  for (let c = 20; c < 250; c++) renderNativeCombatBatch([hit(c)]); // 塞滿 220 列
  if (change) { // 換角色：紀錄重來、編號重來、名字換掉
    push({ character: { charId: cid + 1, name: '另一個人', map: 'prontera' }, equipment: gear, kills: 1, derived: { hp: 9, zeny: 7 } }); renderNativeCombatBatch([hit(1), hit(2), hit(3, '擊倒 波利 (3)')]);
    out.switched = { id: nativeLogCharacterId, ids: nativeCombatEventIds.size };
  }
  await frames(2);
  // ---- 離開 ----
  const steps = []; let frame = 0;
  const seen = new MutationObserver(list => { for (const r of list) for (const n of hall) if (n === r.target || n.contains(r.target)) steps.push([frame, n.id || 'equip-slot']); });
  if (cover) {
    seen.observe(game, { subtree: true, childList: true, characterData: true }); html.classList.remove('odin-fs'); pageUncovered();
    for (; frame < 6; ) { await frames(1); frame++; await Promise.resolve(); }
  }
  seen.disconnect(); out.steps = [...new Set(steps.map(([f, n]) => `${f} ${n}`))];
  out.shot = await __calm(); out.rows = log.children.length; out.battle = [...document.querySelectorAll('.odin-eye-battle .event span')].map(n => n.textContent);
  out.bottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 5; out.owing = hallDraws.size;
  playCombatSound = was; return out;
}
async function opened(transformAsset, act) {
  const s = await openSightPage({ viewport: { width: 390, height: 844 }, transformAsset });
  try {
    await s.page.addInitScript(SHOT); await s.page.addInitScript(() => localStorage.setItem('ghostIsland.odinEye.open', '2')); // 眼睛記住全開：進頁就是全開
    s.page.setDefaultTimeout(120000); await s.enter(); await s.until('開眼請求', () => s.posts.length > 0, 60000); await s.until('開眼', async () => { if (await s.isOpen()) return true; s.receipt(s.posts.at(-1)); s.eye(true); s.base(0); await s.settled(); return s.isOpen(); }, 120000); // 伺服器答應開眼（機器很慢時頁面會重問，就再答一次）：不答應的話眼睛等久了會自己收掉
    await s.until('眼睛全開', () => s.evaluate(() => odinDamageView?.state().level === 'full'), 60000);
    const got = await act(s); assert.deepEqual(s.errors, []); return got;
  } finally { await s.close(); }
}
const run = (cover, change, transform) => opened(transform, s => s.evaluate(play, [cover, change]));
// 真的把連線拔掉：鎖畫面、重連、伺服器送新的整包（這個夾具的整包不帶背包：兩邊的背包都停在「載入中」）、之後照常推送
const dropped = (cover, transform) => opened(transform, async s => {
  await s.evaluate(async cover => { hallSeen = (await import('/lobby-stage.mjs')).sceneryCovered; if (cover) { document.documentElement.classList.add('odin-fs'); pageCovered(); } }, cover);
  s.delta({ hp: [77, 100] }); await s.settled(); const before = s.streams(); s.dropStream();
  await s.until('重連', async () => s.streams() > before && await s.evaluate(() => !connectionLock.isLocked() && lastState.derived.hp === 100), 60000); await s.settled();
  await s.until('重連後的推送', async () => { s.delta({ hp: [33, 100], x: 171, zeny: 12 }); await s.settled(); return await s.evaluate(() => lastState.derived.hp === 33); }, 60000); await s.evaluate(() => __frames(4)); const out = { data: await s.evaluate(() => [lastState.derived.hp, lastState.derived.playerX]), shown: await s.evaluate(() => document.querySelector('#hpText').textContent) };
  await s.evaluate(cover => { if (cover) { document.documentElement.classList.remove('odin-fs'); pageUncovered(); } }, cover);
  out.shot = await s.evaluate(() => __calm()); out.owing = await s.evaluate(() => hallDraws.size); return out;
});
// 有視窗浮在風景上（重連的鎖、角色視窗…）：看得到，照舊畫
const windowed = transform => opened(transform, s => s.evaluate(async () => {
  hallSeen = (await import('/lobby-stage.mjs')).sceneryCovered; const wait = () => __frames(6), words = [], hp = async n => { applyPushed({ partial: true, character: { charId: lastState.character.charId }, derived: { hp: n, maxHp: 100 } }); await wait(); words.push(document.querySelector('#hpText').textContent); };
  await hp(90); document.documentElement.classList.add('odin-fs'); pageCovered(); await wait(); await hp(80); const box = document.createElement('div'); box.setAttribute('role', 'dialog'); box.textContent = '視窗'; box.style.cssText = 'position:fixed;inset:0;z-index:50'; document.querySelector('#game').append(box); await wait(); await hp(70); box.remove(); await wait(); await hp(60);
  return words;
}));
const once = new Map(), open = change => once.get(change) ?? once.set(change, run(false, change).catch(error => { once.delete(change); throw error; })).get(change); // 沒蓋住過的那一次，正式版只跑一次
function sameHall(a, b) { // 哪一行不同就說哪一行，不倒整頁
  const x = a.split('\n'), y = b.split('\n'), i = x.findIndex((line, k) => line !== y[k]);
  assert.ok(i < 0 && x.length === y.length, `第 ${i} 行：從沒蓋住「${x.slice(Math.max(0, i - 3), i + 2).join(' ')}」，蓋住過「${y.slice(Math.max(0, i - 3), i + 2).join(' ')}」`);
}

const CHECKS = {
  async leave(transform) {
    const [never, covered] = [await open(false), await run(true, false, transform)];
    assert.deepEqual(covered.now, never.now, '蓋住期間：資料、去重編號、音效、擊殺特效、地圖樣本都是當下');
    assert.ok(never.now.sound >= 2 && never.now.kicked, `這一串真的有音效、有擊殺：${JSON.stringify(never.now)}`);
    assert.deepEqual(covered.touched, [], '蓋住時大廳一個字都沒動'); assert.equal(covered.rowsOnPage, 0, '紀錄列不在頁面上');
    assert.equal(covered.rows, 220); assert.equal(covered.bottom, true); assert.equal(covered.owing, 0, '欠的都還了');
    assert.deepEqual(covered.battle, never.battle, '戰鬥訊息窗是同一頁'); assert.equal(covered.battle.length, 40);
    sameHall(never.shot, covered.shot);
    const at = name => covered.steps.filter(x => x.endsWith(` ${name}`)).map(x => Number(x.split(' ')[0])); // 分格：能力值、背包、裝備格不在同一格重建
    const when = [at('stats'), at('inventoryList'), at('equip-slot')].map(x => Math.min(...x)); assert.ok(when[0] < when[1] && when[1] < when[2], `分三格補：${covered.steps.join('、')}`);
  },
  async change(transform) {
    const [never, covered] = [await open(true), await run(true, true, transform)];
    assert.deepEqual(covered.switched, never.switched, '換角色：紀錄的角色與編號當下換掉'); assert.deepEqual(never.switched.ids, 3);
    assert.equal(covered.owing, 0); sameHall(never.shot, covered.shot); assert.ok(covered.shot.includes('另一個人'));
  },
};
Object.assign(CHECKS, {
  async reconnect(transform) {
    const [never, covered] = [await (once.get('drop') ?? once.set('drop', dropped(false)).get('drop')), await dropped(true, transform)];
    assert.deepEqual(covered.data, [33, 171]); assert.notEqual(covered.shown, '33 / 100', '重連好了又是蓋住：不畫'); assert.equal(never.shown, '33 / 100');
    assert.equal(covered.owing, 0); sameHall(never.shot, covered.shot);
  },
  async window(transform) { assert.deepEqual(await windowed(transform), ['90 / 100', '90 / 100', '70 / 100', '70 / 100'], '蓋住不畫、視窗開著照畫、關掉又不畫'); },
});
CHECKS.reconnect.mutants = [['重連後的整包沒還', '/app.js', '    try { draw(); }', "    try { if (part !== 'header' && part !== 'character') draw(); }"]];
CHECKS.window.mutants = [['視窗開著也不畫', '/app.js', "classList.contains('odin-fs') && !hallSeen();", "classList.contains('odin-fs');"]];
CHECKS.leave.mutants = [
  ['推送照畫', '/app.js', "const hallHidden = () => document.documentElement.classList.contains('odin-fs') && !hallSeen();", 'const hallHidden = () => false;'],
  ['離開沒補', '/app.js', 'renderNativeLogFreshness(); payHall();', 'renderNativeLogFreshness();'],
  ['一格全補', '/app.js', "HALL_FRAME_ENDS = new Set(['character', 'bag'])", 'HALL_FRAME_ENDS = new Set()'],
  ['地圖也欠著：新圖的列變歷史、沒有聲音', '/app.js', "  updateNativeLogMap(derived?.map); // never owed", "  if (!document.documentElement.classList.contains('odin-fs')) updateNativeLogMap(derived?.map); // never owed"],
  ['背包清單也欠著', '/player-items.js', "  inventoryItems = inventoryLoading ? [] : globalThis", "  if (!document.documentElement.classList.contains('odin-fs')) inventoryItems = inventoryLoading ? [] : globalThis"],
  ['小地圖樣本也欠著', '/player-minimap.js', '  minimapLive = live;\n', "  if (!document.documentElement.classList.contains('odin-fs')) minimapLive = live;\n"],
  ['收著的列沒搬回來', '/native-log-presentation.js', 'if (parked) { log.append(...parked.childNodes); parked = null; }', 'if (parked) parked = null;'],
  ['列照樣掛在頁面上', '/native-log-presentation.js', "      return parked ?? log;", '      return log;'],
  ['擊殺特效沒接', '/app.js', '  logParked: list => odinDamageView?.watchRows?.(list)', '  logParked: () => {}'],
  ['訊息窗沒接上蓋著時的列', '/odin-eye.js', 'rowsMoved(); battleRows([]); }', 'rowsMoved(); }'],
];
CHECKS.change.mutants = [['訊息窗把搬回來的列又補一次', '/odin-eye.js', 'refillBattle() { st.observer?.takeRecords?.();', 'refillBattle() {'],
  ['換角色也欠著', '/app.js', '!== nativeLogCharacterId) resetNativeLog(c.charId);', "!== nativeLogCharacterId && !document.documentElement.classList.contains('odin-fs')) resetNativeLog(c.charId);"]];

test('大廳：蓋住一陣子再離開，和從沒蓋住過逐項相同；蓋住時只收資料', TIMEOUT, () => CHECKS.leave());
test('大廳：蓋住時換角色，離開後和從沒蓋住過逐項相同', TIMEOUT, () => CHECKS.change());
test('大廳：蓋住時斷線重連，離開後和從沒蓋住過逐項相同', TIMEOUT, () => CHECKS.reconnect());
test('大廳：全螢幕上有視窗開著時照舊畫', TIMEOUT, () => CHECKS.window());
for (const [name, check] of Object.entries(CHECKS)) for (const [what, file, from, to] of check.mutants) test(`故意改壞必須紅：${what}`, TIMEOUT, async () => {
  let hits = 0; const swap = (path, source) => { if (path !== file) return source; hits++; assert.equal(source.split(from).length, 2, `錨點要剛好一處：${from}`); return source.replace(from, () => to); };
  await assert.rejects(CHECKS[name](swap), { code: 'ERR_ASSERTION' }); assert.ok(hits > 0, '改壞的檔真的送出去了');
});
