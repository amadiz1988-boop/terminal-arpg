// G8L-211 web-perf-bisect（R34 回滾：手機網路下 logo 那輪還在抓世界樹 290 組 NPC 時角色換了地圖，下一輪又把大廳＋NPC 全部重列、在玩家走動時下載）。
// 規則：大廳那段（大廳、世界樹 NPC、服務影片）是 logo 那輪的；那輪開始下載後，就算被下一張地圖打斷，之後的輪也不再列（沒抓到的用到時由 Legacy 自己載）；
// 還在列清單／量大小就被打斷（一個檔都沒開始）的，之後那輪照樣列。假 fetch 用真 ReadableStream；變異都在記憶體改 opening-preload.mjs 原始碼。
// test-g211-opening-preload.mjs 已到 800 行上限，這條規則放這裡（同檔的 lobbyAfterLogin／lobbyDoneWithoutLobby 仍在原檔）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const PRELOAD = fs.readFileSync(path.resolve(import.meta.dirname, '../ops/ro-stack/dashboard/opening-preload.mjs'), 'utf8').replaceAll('\r\n', '\n');
const load = source => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const swap = (source, from, to) => { assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return source.replace(from, () => to); };
const red = name => error => { console.log(`mutant ${name} red: ${String(error.message).split('\n')[0].slice(0, 140)}`); return error instanceof assert.AssertionError; };
const drain = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
// 假伺服器：files = { url: 位元組數 | { size, gate } }；gate 放行前該檔內容不送（中止時以錯誤結束）。
function fakeNet(files) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET' });
    const spec = typeof files[url] === 'object' ? files[url] : { size: files[url] };
    if (files[url] === undefined) return new Response(null, { status: 404 });
    const body = new ReadableStream({ async start(controller) {
      if (spec.gate) await Promise.race([spec.gate, new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))]).catch(error => { controller.error(error); throw error; });
      controller.enqueue(new Uint8Array(spec.size)); controller.close();
    } });
    return new Response(body, { status: 200 });
  };
  return { fetch, gets: () => calls.filter(c => c.method === 'GET').map(c => c.url) };
}
const L = "if (!signal.aborted && listed.some(item => item.part === 'lobby')) lobbyDone = true;";

async function lobbyOncePerPage({ createOpeningPreload }) {
  let release; const gate = new Promise(resolve => { release = resolve; });
  const net = fakeNet({ '/npc.spr': { size: 10, gate }, '/lobby.mp4': 10, '/m1': 10, '/m2': 10 }), asked = [];
  const list = async ({ map, lobby }) => { asked.push(lobby === null ? 'no-lobby' : 'lobby'); return [...(lobby !== null ? [{ url: '/npc.spr', bytes: 10, part: 'npc' }, { url: '/lobby.mp4', bytes: 10, part: 'lobby' }] : []), ...(map ? [{ url: `/${map}`, bytes: 10, part: 'map' }] : [])]; };
  let pre = createOpeningPreload({ fetch: net.fetch, list, now: () => true, saveData: () => false });
  pre.map('m1'); await drain();
  assert.deepEqual(net.gets(), ['/npc.spr', '/lobby.mp4', '/m1'], 'logo 那輪：大廳那段開始下載（NPC 還在抓）');
  pre.map('m2'); await drain(); release(); await drain();
  assert.deepEqual([asked, net.gets().slice(3)], [['lobby', 'no-lobby'], ['/m2']], '開始下載後被下一張地圖打斷：下一輪不再列大廳／NPC（沒抓到的用到時由 Legacy 自己載）');
  let opened; const listing = new Promise(resolve => { opened = resolve; }); const asked2 = [];
  pre = createOpeningPreload({ fetch: fakeNet({ '/m1': 10, '/m2': 10, '/m3': 10, '/lobby.mp4': 10 }).fetch, now: () => true, saveData: () => false,
    list: async ({ map, lobby }) => { asked2.push(lobby === null ? 'no-lobby' : 'lobby'); if (asked2.length === 1) await listing; else if (asked2.length === 2) await new Promise(() => {}); return [...(lobby !== null ? [{ url: '/lobby.mp4', bytes: 10, part: 'lobby' }] : []), { url: `/${map}`, bytes: 10, part: 'map' }]; } });
  pre.map('m1'); await drain(); pre.map('m2'); await drain(); opened(); await drain(); pre.map('m3'); await drain(); // m1 cut off while listing, then m2 too
  assert.deepEqual(asked2, ['lobby', 'lobby', 'lobby'], '還在列清單就被打斷（一個檔都沒開始）：之後那輪照樣列大廳');
}

void test('大廳那段每頁只列一次：logo 那輪開始下載後被換圖打斷，下一輪不重列', () => load(PRELOAD).then(lobbyOncePerPage));
const BAD = {
  lobbyDoneEvenAborted: swap(PRELOAD, L, "if (listed.some(item => item.part === 'lobby')) lobbyDone = true;"),
  lobbyDoneAfterRun: swap(PRELOAD, `      ${L}\n`, '').replace('      }));\n    } finally', `      }));\n      ${L}\n    } finally`), // R7 的舊位置：整輪跑完才算
  lobbyNeverDone: swap(PRELOAD, L, ''),
};
for (const [name, source] of Object.entries(BAD)) void test(`變異 ${name} 必須紅`, () => assert.rejects(() => load(source).then(lobbyOncePerPage), red(name)));
