#!/usr/bin/env node
// G8L-211 淡水版的地圖清單（使用者 12/26 看過河、湖、池塘、護城河四種：「都 OK 了」→ 鋪到全部有水的地圖）：每張圖照地形自動分是哪一種，不逐張手調，寫成 ops/ro-stack/dashboard/odin-fresh-maps.mjs。
//   node scripts/gen-odin-fresh-maps.mjs --check（和 repo 裡的一樣嗎）| --write | [地圖 …]（印出那幾張怎麼分的）
// 只讀客戶端的 .rsw（水的種類）與 .gnd（地面高低），位置同 odin-map-ties.mjs（RO_CLIENT_FULL_ROOT）。玩家去得到的地圖：public/ro/data/odin-map-cells/index.json。
// 分法：一塊水＝八方相連、整格平均在水面下的地面。到岸的距離 → 多寬、多長；同一條橫（直）線上連續的岸多長 → 岸直不直（自然的岸 2～4 格，人工水道十幾格）；碰到幾邊圖邊 → 是不是穿過去。一張圖取面積最大的那一種。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { climateOf } from '../ops/ro-stack/dashboard/odin-gfx-sky.mjs';
import { enclosed } from '../ops/ro-stack/dashboard/odin-hunt-director.mjs';

const REPO = resolve(import.meta.dirname, '..'), DASH = join(REPO, 'ops/ro-stack/dashboard'), CLIENT = process.env.RO_CLIENT_FULL_ROOT ?? 'E:/codex-task-data/ro-client-full', OUT = join(DASH, 'odin-fresh-maps.mjs'), KINDS = ['river', 'lake', 'canal', 'pond'];
// 海：看過俯瞰圖與地名定的（之後換海面版，odin-sea.mjs SEAS），這裡只負責不要把它們分成河、湖。同一批裡沒列到、四面都是水的島，照形狀也認得出來
const SEA = new Set('alberta izlude izlude_a izlude_b izlude_c izlude_d comodo cmd_fild02 cmd_fild04 cmd_fild07 cmd_fild09 malangdo ayothaya amatsu lasagna harboro1 malaya dewata brasilis moscovia mosk_fild02 tur_dun01 hugel hu_fild06 odin_tem01 odin_tem02 odin_tem03 nameless_n moc_fild16 moc_fild17 moc_fild18 pay_fild06 pay_fild09 pay_fild10 lou_fild01 gef_fild01 gef_fild09 prt_fild06'.split(' '));
const MOAT = new Set(['prontera', 'prt_fild01']); // 普隆德拉的護城河（跨兩張圖）岸是土坡，照形狀像河，其實不流
const OWN = new Set(['iz_dun00', 'iz_dun01']); // 海底洞窟的水是另一套（odin-undersea.mjs）
const SPECIAL = { 4: 'lava', 6: 'lava', 5: 'swamp', 8: 'swamp', 9: 'swamp', 7: 'magic', 10: 'magic', 11: 'magic' }; // 原廠水的種類（Loaders/World.js water.type）：這幾種不是清水，照舊

// { W, H（片數，一片 2 格）, up（有地面的頂面）, wet（在水面下）, type }
export function waterOf(world, ground) {
  const { width: W, height: H, surfaces } = ground, water = ground.version >= 1.8 ? ground.water : world.water, up = new Uint8Array(W * H), wet = new Uint8Array(W * H);
  surfaces.forEach((s, i) => { up[i] = Number(s.tile_up > -1); wet[i] = Number(up[i] && (s.height[0] + s.height[1] + s.height[2] + s.height[3]) / 4 > water.level); }); return { W, H, up, wet, type: water.type };
}
// 每一塊水：n 幾片、R 最寬處離岸多遠、wide 平均寬、long 面積÷寬、shore 岸多長、open 通到圖外多長、run 岸多直、sides 碰到幾邊圖邊、span 同一邊圖邊上所有水塊加起來佔多長（0～1；露出好幾段＝同一條河沿著圖邊走）
export function pieces({ W, H, wet, up }) {
  const N = W * H, id = new Int32Array(N).fill(-1), Q = new Int32Array(N), out = [], inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H, FOUR = [[1, 0], [-1, 0], [0, 1], [0, -1]], EDGE = 2; // EDGE：最外面這幾片多半沒鋪地面
  // 小島不算岸：不碰圖邊、面積不到旁邊那片水三成五的陸地，量寬度時當成水（火口湖中間的島不會把湖切成一圈河）
  const flood = (start, tag, ok, other) => { let a = 0, b = 1; Q[0] = start; tag[start] = start; while (a < b) { const i = Q[a++], x = i % W, y = (i - x) / W; for (const [p, q] of FOUR) { const j = x + p + (y + q) * W; if (!inside(x + p, y + q) || !up[j]) other(-1); else if (!ok(j)) other(j); else if (tag[j] < 0) { tag[j] = start; Q[b++] = j; } } } return b; };
  const isle = new Uint8Array(N), lake = new Int32Array(N).fill(-1), land = new Int32Array(N).fill(-1), size = {}; for (let s = 0; s < N; s++) if (wet[s] && lake[s] < 0) size[s] = flood(s, lake, j => wet[j], () => {});
  for (let s = 0; s < N; s++) { if (!up[s] || wet[s] || land[s] >= 0) continue; let edge = false, big = 0; const n = flood(s, land, j => !wet[j], j => { if (j < 0) edge = true; else big = Math.max(big, size[lake[j]]); }); if (!edge && n < 0.35 * big) for (let q = 0; q < n; q++) isle[Q[q]] = 1; }
  // 到岸的距離：兩趟倒角距離；圖外當作水繼續，貼著圖邊的水才不會量窄
  const D = new Float32Array(N).fill(1e4), at = (x, y) => (inside(x, y) ? D[x + y * W] : 1e4); for (let i = 0; i < N; i++) if (up[i] && !wet[i] && !isle[i]) D[i] = 0;
  for (const s of [1, -1]) for (let v = 0; v < H; v++) for (let u = 0; u < W; u++) { const x = s > 0 ? u : W - 1 - u, y = s > 0 ? v : H - 1 - v, i = x + y * W; D[i] = Math.min(D[i], at(x - s, y) + 1, at(x, y - s) + 1, at(x - s, y - s) + 1.414, at(x + s, y - s) + 1.414); }
  for (let s = 0; s < N; s++) {
    if (!wet[s] || id[s] >= 0) continue; const k = out.length, side = [0, 0, 0, 0]; let a = 0, b = 1, R = 0, sum = 0, shore = 0, open = 0; Q[0] = s; id[s] = k;
    while (a < b) {
      const i = Q[a++], x = i % W, y = (i - x) / W; sum += D[i]; R = Math.max(R, Math.min(D[i], 200));
      for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) {
        if (!p && !q) continue; const X = x + p, Y = y + q, j = X + Y * W, flat = !p || !q;
        if (X < EDGE || Y < EDGE || X >= W - EDGE || Y >= H - EDGE || !up[j]) { if (flat) { open++; const e = [X < 3, X >= W - 3, Y < 3, Y >= H - 3].indexOf(true); if (e >= 0) side[e]++; } if (!inside(X, Y) || !wet[j]) continue; }
        if (!wet[j]) shore += Number(flat); else if (id[j] < 0) { id[j] = k; Q[b++] = j; }
      }
    }
    let len = 0, sq = 0; const bank = (x, y, X, Y) => id[x + y * W] === k && X >= EDGE && Y >= EDGE && X < W - EDGE && Y < H - EDGE && up[X + Y * W] && !wet[X + Y * W] && !isle[X + Y * W];
    for (const [dx, dy] of FOUR) for (let u = 0; u < (dy ? H : W); u++) { let run = 0; for (let v = 0; v <= (dy ? W : H); v++) { const x = dy ? v : u, y = dy ? u : v; if (inside(x, y) && bank(x, y, x + dx, y + dy)) run++; else { len += run; sq += run * run; run = 0; } } }
    const wide = 4 * sum / b; out.push({ n: b, R, wide, long: b / Math.max(1, wide), shore, open, run: sq / Math.max(1, len), side, sides: side.filter(v => v > 1).length });
  }
  const spans = [0, 1, 2, 3].map(k => { const on = new Uint8Array(k < 2 ? H : W); for (let i = 0; i < N; i++) if (id[i] >= 0) { const x = i % W, y = (i - x) / W; if ([x < 8, x >= W - 8, y < 8, y >= H - 8][k]) on[k < 2 ? y : x] = 1; } return out.filter(p => p.side[k] > 1).length > 1 ? on.reduce((a, b) => a + b, 0) / on.length : 0; });
  return out.map(p => ({ ...p, span: Math.max(0, ...spans.map((v, k) => (p.side[k] > 1 ? v : 0))) }));
}
export function kindOf(p, { W, H, type }, map, indoor) {
  if (SPECIAL[type]) return SPECIAL[type]; const bend = p.long / Math.max(1, p.wide), size = p.n / (W * H);
  if (p.open && SEA.has(map) && size > 0.02) return 'sea'; if (p.open && p.sides === 4 && size > 0.5) return indoor ? 'cave' : 'sea'; // 四邊都是水、佔一半以上＝島；室內的（火山島）另列
  if (p.run >= 7 && (indoor || (p.wide < 30 && !(p.sides >= 2 && p.run < 14))) || (indoor && !p.sides && p.open > p.shore)) return 'canal'; // 直直的岸，或四周沒有地面的水槽
  if ((p.sides >= 2 && bend >= 1.8) || (bend >= 3 && p.long >= 24 && (p.sides || p.R < 7)) || (p.span > 0.35 && p.n < 0.12 * W * H)) return 'river'; // 穿過圖的、又長又窄的（沒有通到圖外的，寬的地方不能太寬：那是狹長的湖，水不流）、沿著圖邊一段一段露出來的
  return p.R >= 7 ? 'lake' : 'pond';
}
// 這張圖是哪一種：每一塊分好，面積加起來最大的那一種；沒有水＝null
export function sortMap(map, water, base = map) { // base：別名指到的那張（競技場用城鎮的地形，世界樹用 splendide 的）：海與護城河看它，室內室外看自己
  const indoor = climateOf(map) === 'indoor', by = {}; for (const p of pieces(water)) { const kind = MOAT.has(base) ? 'canal' : kindOf(p, water, base, indoor); by[kind] = (by[kind] ?? 0) + p.n; }
  const [kind = null] = Object.entries(by).toSorted((a, b) => b[1] - a[1])[0] ?? []; return { map, kind, by, indoor };
}
export const textOf = rows => [ // 檔案內容：每一種一串地圖名，照字母排
  '// 由 scripts/gen-odin-fresh-maps.mjs 照地形產生，不要手改（--check 會重算比對）。river 河、lake 湖、canal 護城河與人工水道、pond 池塘；室內（下水道、城堡、洞窟）由 odin-gfx-sky.mjs climateOf 判斷，用同一種水、不映天空。',
  '// 不在這裡的有水地圖照舊用原廠水：海（之後換 odin-sea.mjs）、沼澤與岩漿、海底洞窟（odin-undersea.mjs）。',
  'export const FRESH_MAPS = Object.freeze({', ...KINDS.map(kind => `  ${kind}: '${rows.filter(r => r.kind === kind && !OWN.has(r.map)).map(r => r.map).toSorted().join(' ')}',`), '});',
  '// 地名是野外、地形卻四面高牆的圖：遊戲當成沒有天空的地方（odin-hunt-director.mjs enclosed），水也用室內版。',
  `export const FRESH_SHUT = '${rows.filter(r => r.shut && KINDS.includes(r.kind)).map(r => r.map).toSorted().join(' ')}';`, ''].join('\n');

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!existsSync(join(CLIENT, 'MANIFEST.csv'))) { console.error(`沒有客戶端資料：${CLIENT}（RO_CLIENT_FULL_ROOT）`); process.exit(2); }
  globalThis.self ??= globalThis; const at = f => pathToFileURL(join(REPO, f)).href, [{ RECORD_PATH, clientFile, payloadOf, readClientManifest }, { addKoreanRows }, { addTwRows }, { rblKey }, { default: World }, { default: Ground }, { default: Gat }] = await Promise.all(['scripts/lib/odin-rbl-assets.mjs', 'scripts/lib/odin-rbl-kr.mjs', 'scripts/lib/odin-rbl-tw.mjs', 'ops/ro-stack/dashboard/rbl-client-static.mjs', 'ops/ro-stack/dashboard/vendor/rbl/Loaders/World.js', 'ops/ro-stack/dashboard/vendor/rbl/Loaders/Ground.js', 'ops/ro-stack/dashboard/vendor/rbl/Loaders/Altitude.js'].map(f => import(at(f))));
  const manifest = readClientManifest(CLIENT); addKoreanRows(manifest, CLIENT); addTwRows(manifest, CLIENT); const { mapAlias = {} } = JSON.parse(payloadOf(JSON.parse(readFileSync(join(REPO, RECORD_PATH), 'utf8'))).scope);
  const read = name => { const row = manifest.rows.get(rblKey(`data\\${mapAlias[name] ?? name}`)); if (!row) throw new Error(`客戶端沒有 ${name}`); const b = readFileSync(clientFile(CLIENT, row)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
  const flags = process.argv.slice(2).filter(a => a.startsWith('--')), only = process.argv.slice(2).filter(a => !a.startsWith('--')), maps = only.length ? only : JSON.parse(readFileSync(join(REPO, 'public/ro/data/odin-map-cells/index.json'), 'utf8')).selection.maps.map(m => (typeof m === 'string' ? m : m.map ?? m.name)), rows = [], lost = [];
  const shut = map => { const { cells: c, width: w, height: h } = new Gat(read(`${map}.gat`)); return enclosed(w, h, (x, y) => { const i = (x + y * w) * 5; return -(c[i] + c[i + 1] + c[i + 2] + c[i + 3]) / 4; }, (x, y) => Boolean(c[(x + y * w) * 5 + 4] & Gat.TYPE.WALKABLE)); }; // 同 odin-hunt-stage.mjs 換圖時那一次（Altitude.getCellHeight＝一格四角的平均）
  for (const map of maps) try { const row = sortMap(map, waterOf(new World(read(`${map}.rsw`)), new Ground(read(`${map}.gnd`))), (mapAlias[`${map}.gnd`] ?? map).replace(/\.gnd$/, '')); if (row.kind) rows.push({ ...row, shut: !row.indoor && shut(map) }); } catch (error) { lost.push(`${map}：${error.message}`); }
  if (only.length) { for (const r of rows) console.log(r.map, r.kind, r.indoor ? '室內' : r.shut ? '封閉' : '室外', JSON.stringify(r.by)); for (const l of lost) console.log(l); process.exit(lost.length ? 1 : 0); }
  const text = textOf(rows), count = {}; for (const r of rows) { const k = `${r.indoor ? '室內' : '室外'} ${r.kind}`; count[k] = (count[k] ?? 0) + 1; } console.log(`玩家去得到 ${maps.length} 張，有水 ${rows.length} 張`, count, lost.length ? `讀不到 ${lost.length} 張：${lost.join('、')}` : '');
  if (flags.includes('--write')) writeFileSync(OUT, text); if (!existsSync(OUT) || readFileSync(OUT, 'utf8').replaceAll('\r', '') !== text) { console.error('和 odin-fresh-maps.mjs 不一致，跑 --write'); process.exit(1); } console.log('odin-fresh-maps.mjs 一致');
}
