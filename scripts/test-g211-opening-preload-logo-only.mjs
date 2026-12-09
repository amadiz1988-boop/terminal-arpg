// G8L-211 web-perf-bisect（R34 回滾的主因）：手機網路下 logo 那輪連 window load 都還沒等到，角色已到世界樹，閒置那輪把大廳段（大廳、世界樹 290 組 NPC、
// 服務影片）全部列進來，在玩家走動時下載（限速 A/B：繞圈期間 580 個 tw_ 請求全來自 opening-preload pull）。
// 規則：大廳段只屬「logo 播放時開始的那輪」；急件（開眼、出發）與閒置那輪都只列地圖；logo 放行後那輪剩下的大廳段也不抓（r2）。沒抓到的用到時由 Legacy 自己載（原廠 EntityView 進視野才載）。
// 假 fetch 用真 ReadableStream；變異都在記憶體改 opening-preload.mjs 原始碼。test-g211-opening-preload.mjs 已到 800 行上限，這條規則放這裡。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const PRELOAD = fs.readFileSync(path.resolve(import.meta.dirname, '../ops/ro-stack/dashboard/opening-preload.mjs'), 'utf8').replaceAll('\r\n', '\n');
const load = source => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const swap = (source, from, to) => { assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return source.replace(from, () => to); };
const red = name => error => { console.log(`mutant ${name} red: ${String(error.message).split('\n')[0].slice(0, 140)}`); return error instanceof assert.AssertionError; };
const drain = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
function fakeNet() {
  const gets = [];
  const fetch = async (url, init = {}) => { if ((init.method ?? 'GET') === 'GET') gets.push(url); return new Response(new Uint8Array(10), { status: 200 }); };
  return { fetch, gets };
}
// 清單：大廳段（lobby !== null）＝大廳影片＋一個世界樹 NPC＋一支服務影片；再加這張地圖。asked 記每輪 [地圖, 有沒有大廳段]。
const lister = asked => async ({ map, lobby }) => { asked.push([map, lobby !== null]);
  return [...(lobby !== null ? [{ url: '/lobby.mp4', bytes: 10, part: 'lobby' }, { url: '/tw_1.spr', bytes: 10, part: 'npc' }, { url: '/svc.mp4', bytes: 10, part: 'service' }] : []), ...(map ? [{ url: `/${map}`, bytes: 10, part: 'map' }] : [])]; };

async function logoOnly({ createOpeningPreload }) {
  // 限速重現：logo 那輪還在等 window load，logo 收掉、角色到世界樹，閒置那輪開跑。
  let splash = true, pageLoaded; const page = new Promise(resolve => { pageLoaded = resolve; });
  const net = fakeNet(), asked = [], idles = [];
  let pre = createOpeningPreload({ fetch: net.fetch, list: lister(asked), now: () => splash, idle: fn => idles.push(fn), saveData: () => false, loaded: () => page });
  pre.map('prontera'); await drain();
  splash = false; pre.map('g8l_hub'); idles.shift()(); await drain(); pageLoaded(); await drain();
  assert.deepEqual([asked.find(([map]) => map === 'g8l_hub'), net.gets], [['g8l_hub', false], ['/g8l_hub']], '閒置那輪（logo 已收）：只列地圖，不抓大廳影片與世界樹 NPC');
  // 急件（logo 還在播時按開眼）：只列地圖。
  const asked2 = [], net2 = fakeNet();
  pre = createOpeningPreload({ fetch: net2.fetch, list: lister(asked2), now: () => true, saveData: () => false });
  pre.map('m', true); await drain();
  assert.deepEqual([asked2, net2.gets], [[['m', false]], ['/m']], '急件那輪（logo 播放中也一樣）：只列地圖');
  // logo 播放時開始的那輪：照列大廳段（R7：世界樹 NPC 在 logo 期間下載）。
  const asked3 = [], net3 = fakeNet();
  pre = createOpeningPreload({ fetch: net3.fetch, list: lister(asked3), now: () => true, saveData: () => false });
  pre.map('prontera'); await drain();
  assert.deepEqual([asked3, net3.gets.toSorted((a, b) => a.localeCompare(b))], [[['prontera', true]], ['/lobby.mp4', '/prontera', '/svc.mp4', '/tw_1.spr']], 'logo 那輪：大廳、世界樹 NPC、服務影片、地圖都抓');
  // r2（使用者 12/09）：logo 那輪還沒抓完 logo 就放行（20 秒沒進度）：之後大廳段不再抓、也不再算進進度，地圖照抓。
  const net4 = fakeNet(); let logo4 = true, busy4 = true;
  pre = createOpeningPreload({ fetch: net4.fetch, list: lister([]), now: () => logo4, busy: () => busy4, saveData: () => false });
  pre.map('prontera'); await drain();
  logo4 = false; busy4 = false; await new Promise(resolve => setTimeout(resolve, 250)); await drain();
  assert.deepEqual([net4.gets, pre.progress()], [['/prontera'], { loaded: 10, total: 10, sized: true, done: true }], 'logo 收掉後：只抓地圖，大廳段不抓、不算進總量');
}

void test('大廳段只屬 logo 那輪：閒置與急件那輪只列地圖（web-perf-bisect）', () => load(PRELOAD).then(logoOnly));
const BAD = {
  idleLobbyR7: () => swap(PRELOAD, 'withLobby = !lobbyDone && logo;', 'withLobby = !lobbyDone && !urgent;'), // 改前（R7）：閒置那輪也列
  idleCalledLogo: () => swap(PRELOAD, 'void start(name); }); // R7', 'void start(name, false, true); }); // R7'),
  urgentCalledLogo: () => swap(PRELOAD, 'void start(name, urgent, !urgent);', 'void start(name, urgent, true);'),
  logoNeverLobby: () => swap(PRELOAD, 'void start(name, urgent, !urgent);', 'void start(name, urgent);'),
  lobbyAfterLogo: () => swap(PRELOAD, 'if (withLobby && LOBBY_PARTS.has(item.part) && !now()) mine.total -= item.bytes; else ', ''),
  skipWhileLogo: () => swap(PRELOAD, 'LOBBY_PARTS.has(item.part) && !now())', 'LOBBY_PARTS.has(item.part))'),
  skipMapToo: () => swap(PRELOAD, "new Set(['lobby', 'npc', 'service'])", "new Set(['lobby', 'npc', 'service', 'map'])"),
  serviceAfterLogo: () => swap(PRELOAD, "new Set(['lobby', 'npc', 'service'])", "new Set(['lobby', 'npc'])"),
  skippedStillOwed: () => swap(PRELOAD, '!now()) mine.total -= item.bytes; else', '!now()) {} else'),
};
for (const [name, source] of Object.entries(BAD)) void test(`變異 ${name} 必須紅`, () => assert.rejects(() => load(source()).then(logoOnly), red(name)));
