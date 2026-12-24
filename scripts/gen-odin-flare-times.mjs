// G8L-211 技能的光亮多久：.str 特效在原廠特效表裡沒有寫長度（EffectManager.js 給 endTick -1），長度在檔案自己身上。這支把會發光的每一個檔算一遍「畫面上還亮著到第幾毫秒」，印出 odin-gfx-actor.mjs FLARE_MS 那一行。
// 用法：node scripts/gen-odin-flare-times.mjs <客戶端資料夾>（只讀）。原廠特效檔換版才要重跑。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACTOR, flareColor } from '../ops/ro-stack/dashboard/odin-gfx-actor.mjs';
import { clientFile, readClientManifest } from './lib/odin-rbl-assets.mjs';
const RBL = join(import.meta.dirname, '../ops/ro-stack/dashboard/vendor/rbl'); Object.assign(globalThis, { window: globalThis, SEEK_CUR: 1 }); // BinaryReader.js 掛在 window 上的常數
const { default: Str } = await import('../ops/ro-stack/dashboard/vendor/rbl/Loaders/Str.js');
// 一層在第 q 格畫多大、多亮（StrEffect.js calculateAnimation 的簡化：透明度 × 大小；發光的混色算全份，一般混色算三成）
function lightOf(layer, q) {
  let from = -1, to = -1, last = 0, source = 0; layer.animations.forEach((a, i) => { if (a.frame <= q) { if (a.type === 0) from = i; if (a.type === 1) to = i; } last = Math.max(last, a.frame); if (a.type === 0) source = Math.max(source, a.frame); });
  if (!layer.texcnt || from < 0 || (to < 0 && last < q)) return 0; const A = layer.animations[from], T = layer.animations[to], moving = to === from + 1 && T.frame === A.frame; if (!moving && T && source <= A.frame) return 0;
  const n = moving ? q - A.frame : 0, xy = moving ? A.xy.map((v, i) => v + T.xy[i] * n) : A.xy, alpha = A.color[3] + (moving ? T.color[3] * n : 0);
  return Math.max(0, alpha) * Math.max(1, Math.abs(xy[1] - xy[0])) * Math.max(1, Math.abs(xy[6] - xy[4])) * (A.color[0] + A.color[1] + A.color[2]) / 3 * ([1, 2, 7].includes(A.destalpha) ? 1 : 0.3);
}
export function litUntil(str) { const at = Array.from({ length: str.maxKey + 1 }, (_, q) => str.layers.reduce((n, l) => n + lightOf(l, q), 0)), top = Math.max(...at); return Math.round(at.findLastIndex(v => v > top * 0.08) / str.fps * 1000); }
if (process.argv[2]) {
  const root = process.argv[2], manifest = readClientManifest(root), rows = new Map([...manifest.rows].filter(([k]) => /\.str$/i.test(k)).map(([k, row]) => [k.toLowerCase().replaceAll('\\', '/'), row])), times = {};
  for (const [, file] of readFileSync(join(RBL, 'DB/Effects/EffectTable.js'), 'utf8').matchAll(/^\s*file: '([^']+)'/gm)) {
    if (!flareColor(file)) continue; const path = file.toLowerCase().replaceAll('\\', '/'), name = path.split('/').pop();
    for (const n of path.includes('%d') ? [1, 2, 3, 4, 5] : ['']) for (const [k, row] of rows) if (k.endsWith(`/effect/${path.replace('%d', n)}.str`)) { const b = readFileSync(clientFile(root, row)); times[name] = Math.max(times[name] ?? 0, litUntil(new Str(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), ''))); }
  }
  const late = Object.entries(times).filter(([, ms]) => ms > ACTOR.flare.holdMs + ACTOR.flare.fallMs).sort(([a], [b]) => (a < b ? -1 : 1));
  console.log(`const FLARE_MS = { ${late.map(([k, v]) => `${/^\w+$/.test(k) ? k : `'${k}'`}: ${v}`).join(', ')} };`); console.error(`發光的檔 ${Object.keys(times).length} 個，原本太早熄的 ${late.length} 個`);
}
