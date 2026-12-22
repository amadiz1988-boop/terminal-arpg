#!/usr/bin/env node
// G8L-211 城鎮自動探索：全部城鎮的軌跡量尺（手動工具，要原廠素材抽出的原始資料，CI 跑的是 test-g211-odin-drone-auto.mjs 的合成城）。
// 先抽：node scripts/bake-odin-drone-auto.mjs --client <ro-client-full> --report <目錄> --raw-cache <地圖…>；再量：
// node scripts/gauge-odin-town-auto.mjs <目錄> [--no-table] [--seeds 1,2,3] [地圖…]。硬規則（硬切、撞牆、露白、死停、貼牆超過 3 秒、黑面、沒主體超過 5 秒、近物貼滿）有一項 違反就 exit 1。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { bakeMap, decodeRaw, encodeTable } from './lib/odin-drone-auto-bake.mjs';
import { fly, measure, stageWorld, stand } from './lib/odin-drone-auto-sim.mjs';
import { decodeTable } from '../ops/ro-stack/dashboard/odin-drone-auto.mjs';

const args = process.argv.slice(2), bare = args.includes('--no-table'), at = args.indexOf('--seeds'), seeds = at < 0 ? [1, 2, 3] : args[at + 1].split(',').map(Number);
const [dir, ...only] = args.filter((a, i) => !a.startsWith('--') && i !== (at < 0 ? -1 : at + 1));
if (!dir) { console.error('usage: node scripts/gauge-odin-town-auto.mjs <raw dir> [--no-table] [--seeds 1,2,3] [map ...]'); process.exit(2); }
const ko = s => new TextDecoder('euc-kr').decode(Buffer.from(String(s), 'latin1')); // RSM 檔名是 CP949（同烘焙入口）
let bad = 0;
for (const file of readdirSync(dir).filter(f => f.endsWith('-raw.json'))) {
  const map = file.slice(0, -9); if (only.length && !only.includes(map)) continue;
  const raw = decodeRaw(JSON.parse(readFileSync(join(dir, file), 'utf8'))); for (const i of raw.inst) i.name = ko(i.f).split('\\').pop().replace(/\.rsm$/i, '');
  const baked = bakeMap(map, raw), table = bare ? null : decodeTable(encodeTable(map, baked, '')), world = stageWorld(raw, baked.w);
  for (const seed of seeds) {
    const r = fly(world, table, { seed, at: stand(raw, baked.w, seed) }), o = measure(world, table, r.frames, { subjects: r.subjects }), broken = o.cuts || o.wall || o.blank || o.still > 0.5 || o.facing > 3 || o.blackSec > 0.4 || o.bare > 5 || o.crowd > 1.5; if (broken) bad++;
    console.log(`${broken ? 'NG' : 'ok'} ${map} 種子${seed} 硬切${o.cuts} 死停${o.still} 穿牆${o.wall} 露白${o.blank} 黑面${o.black}%/${o.blackSec}秒 主體佔比${o.house}% 沒主體最長${o.bare}秒 近物貼滿${o.crowd}秒 貼牆${o.facing} 幾乎不動${o.slow} 速度${o.v} 加速度${o.a} 偏航${o.yawV}/${o.yawA} 俯仰${o.pitchV}/${o.pitchA} 遠近循環${o.cycles} 運鏡${o.kinds.length} 認得出${o.known}秒 最長看不到${o.unknownMax}秒 ｜${o.kinds.join(',')}`);
  }
}
console.log(bad ? `${bad} 趟違反硬規則` : '硬規則全過'); process.exitCode = bad ? 1 : 0;
