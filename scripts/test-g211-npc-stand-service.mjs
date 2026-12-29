// G8L-211 聊天中開世界樹的七項服務（使用者 12/29：聊天和服務互不阻擋）：真的 index.html、真的七個服務面板、真的橫幅和聊天小窗；只有舞台和伺服器是假的。
// 每一項：聊到一半開 → 服務照常開好、聊天窗收掉、人放開；開著的時候點不到人；送出去的指令和沒在聊時一模一樣。關閉、上一頁、連開等原本的檢查照跑一遍（service-shell-exit-check.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { runServiceExitChecks, SERVICES } from './lib/service-shell-exit-check.mjs';

const mount = async () => {
  const [{ createOdinExplore }, { mountGreetBar }, { openNpcChat }] = await Promise.all(['/odin-explore.mjs', '/odin-greet-bar.mjs', '/odin-npc-chat.mjs'].map(u => import(u)));
  const win = document.querySelector('#hunt .combat-window'), id = 'g8l_hub:84:10,10', w = window.npcTalk = { posts: [], chat: null }, q = w.q = { stand: true, p: { who: id, c: { id: 84 } }, x: 103, y: 100, guest: null, at: { d: 4 } };
  const own = { name: '小甲', face: null, hi: ['嘿，你好。'], bye: ['慢走。'], re: Array.from({ length: 5 }, () => [[3, 'flee', '好。'], [3, 'flee', '好。']]), tap: { hi: ['嘿，你好。'] } };
  createOdinExplore({ win, charId: () => 9, viewerToken: () => 't', storage: null, camera: () => 0, look() {}, person: () => false, pick: () => null, post: () => Promise.resolve({}) }).update({ allowed: true, dir: null, near: [] });
  w.bar = mountGreetBar({ polite: { refused() {}, ignored() {}, may: () => true, calm: () => true, cling: () => null, cool() {}, mood: () => 0, thaw() {} }, stand: { get: k => (k === id ? own : null), enter() {} }, mayTap: () => true, allowed: () => true, box: () => win.getBoundingClientRect(), send() {},
    chat: { about: () => null, list: () => ['1'], open: async o => (w.chat = openNpcChat({ ...o, voiceMs: 15000, post: async b => { w.posts.push(b.op ?? 'voice'); return {}; } })) },
    attach: make => { const G = make({ ready: () => true, walkable: () => true, people: () => [], busy: () => [], hero: () => [100, 100], emo() {}, say() {}, show: () => true, pause() {}, foot: () => null, at: () => ({ q, x: 103, y: 100, d: 4 }) }); G.enter(); setInterval(() => G.frame(), 16); return G; } });
  globalThis.roNpcTalkEnd = () => w.bar.end(); // app.js 的那一行
};
const click = (page, selector) => page.evaluate(s => document.querySelector(s).click(), selector);

const run = async ({ transform, services = SERVICES } = {}) => {
  const seen = {}, sent = []; let on = false;
  await runServiceExitChecks({ transform, services,
    beforeOpen: async (page, service) => {
      if (!on) { on = true; page.on('request', r => { if (r.method() === 'POST') sent.push([new URL(r.url()).pathname, r.postDataJSON()?.action ?? null]); }); await click(page, '#game .tabs > button[data-tab="hunt"]'); await page.evaluate(() => { const win = document.querySelector('#hunt .combat-window'); win.classList.add('odin-eye-full'); win.dataset.odinEye = 'open'; }); await page.evaluate(mount); }
      else await click(page, '#game .tabs > button[data-tab="hunt"]');
      await page.waitForFunction(() => window.npcTalk.bar.tap(200, 300) === true); await page.waitForFunction(() => document.querySelector('.odin-greet:not([hidden])')); await page.waitForTimeout(400);
      if (process.env.NPC_STAND_SHOTS && service === 'kafra') await page.screenshot({ path: `${process.env.NPC_STAND_SHOTS}/service-before.png` });
      await page.evaluate(() => { [...document.querySelectorAll('.odin-greet button')].find(b => /聊/.test(b.textContent)).click(); }); await page.waitForFunction(() => window.npcTalk.chat?.state().open === true && window.npcTalk.q.guest); sent.length = 0;
      await click(page, '#game .tabs > button[data-tab="quests"]');
    },
    afterOpen: async (page, service) => {
      assert.deepEqual(await page.evaluate(() => ({ open: window.npcTalk.chat.state().open, box: document.querySelectorAll('.odin-chat').length, guest: window.npcTalk.q.guest, under: Boolean(document.elementFromPoint(200, 300)?.closest('.odin-explore')) })), { open: false, box: 0, guest: null, under: false }, service); // under：手指點下去碰不碰得到走動層
      // web-presence＝換分頁時告訴伺服器在看哪一頁，不碰角色（route-table.mjs：changes no game state）
      seen[service] = sent.map(([path, action]) => action ?? path).filter(x => x !== '/api/web-presence' && !/npc|telemetry|client-log/.test(x)); if (process.env.NPC_STAND_SHOTS && service === 'kafra') await page.screenshot({ path: `${process.env.NPC_STAND_SHOTS}/service-kafra.png` });
    },
  });
  return seen;
};
test('★聊到一半開七項服務，每一項都開得起來、聊天好好結束，角色沒有多收到任何指令', { timeout: 300000 }, async () => {
  const seen = await run(); console.log('SENT', JSON.stringify(seen)); assert.deepEqual(Object.keys(seen), SERVICES);
  for (const [service, list] of Object.entries(seen)) assert.deepEqual(list, service === 'gacha' ? [] : ['service_enter'], `${service}：只送原本進服務那一個指令`);
});

const END = 'globalThis.roNpcTalkEnd?.();';
for (const [service, file] of [['kafra', 'service-entry.mjs'], ['gacha', 'gacha-shell.mjs']]) test(`改壞對照：${file} 沒有先結束聊天，要紅`, { timeout: 90000 }, async () => {
  let hit = 0; const transform = (path, text) => { if (!path.endsWith(`/${file}`)) return text; assert.equal(text.split(END).length, 2, '錨點'); hit++; return text.replace(END, ''); };
  await assert.rejects(run({ transform, services: [service] }), e => e?.code === 'ERR_ASSERTION' && e.actual?.open === true, '沒紅'); assert.ok(hit > 0);
});
