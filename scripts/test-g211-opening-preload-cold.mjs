// G8L-211 web-perf-cold（冷快取＝第一次開遊戲；R38 公網 logo 32～92 秒、logo 期間 1199～1210 筆 TW，暖快取只 42 筆）。
// 規則：logo 那輪的開場預載預設清單不含世界樹整包 NPC（295 組、22 MB）。抵達視野內那 21 組 TW 由舞台 prime 在 logo 後面載＋解碼
// （odin-rbl-stage primeLooks／preloadLooks，test-g211-odin-logo-prime），其餘照 Legacy 進視野才載（EntityView.js:387-417），SW 存下次用。
// 用真的 odin-hub-npcs.mjs 當預設（改前預設會列出 590 個 NPC 檔）；變異在記憶體改 opening-preload.mjs 原始碼。test-g211-opening-preload.mjs 已到 800 行上限。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const PRELOAD = fs.readFileSync(path.resolve(import.meta.dirname, '../ops/ro-stack/dashboard/opening-preload.mjs'), 'utf8').replaceAll('\r\n', '\n')
  .replace("import('./odin-hub-npcs.mjs')", `import('${new URL('../ops/ro-stack/dashboard/odin-hub-npcs.mjs', import.meta.url)}')`);
const load = source => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const swap = (source, from, to) => { assert.equal(source.split(from).length, 2, `mutation anchor: ${from}`); return source.replace(from, () => to); };
const red = name => error => { console.log(`mutant ${name} red: ${String(error.message).split('\n')[0].slice(0, 140)}`); return error instanceof assert.AssertionError; };
const RBL = '/ro/client/rbl/';
const MAP_LIST = { schema: 'odin-rbl-prefetch/2', files: [['data/a.rsw', 1000], ['data/a.gnd', 2000], ['data/texture/t.bmp', 500]] };
const fetch = async url => (url === `${RBL}prefetch/prt_fild08.json` ? new Response(JSON.stringify(MAP_LIST), { status: 200 }) : new Response(null, { status: 404 }));

async function coldRule({ openingPreloadList, npcMedia }) {
  assert.ok((await npcMedia()).length > 500, '真的世界樹表（前提：整包 NPC 仍列得出來）');
  const items = await openingPreloadList({ map: 'prt_fild08', lobby: async () => ['/m/film.mp4'], services: null, bake: null, fetch });
  assert.deepEqual(items.filter(item => item.part === 'npc' || item.url.includes('/sprite/npc/')), [], 'logo 那輪（已登入）預設不列世界樹整包 NPC');
  assert.deepEqual(items.map(item => item.part), ['lobby', 'map', 'map', 'map'], '大廳、地圖照舊');
}
void test('冷快取：logo 預設清單不含世界樹整包 NPC', () => load(PRELOAD).then(coldRule));
void test('變異 coldNpcBack 必須紅', () => assert.rejects(() => load(swap(PRELOAD, 'npcs = null, fetch', 'npcs = npcMedia, fetch')).then(coldRule), red('coldNpcBack')));
