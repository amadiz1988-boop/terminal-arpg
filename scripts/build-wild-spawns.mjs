// 野外圖 → 當地地面怪前 4 種（給觀賞區的畫面用，odin-wild-mobs.mjs）。資料＝遊戲伺服器自己的出怪表，不手填。
// 用法：node scripts/build-wild-spawns.mjs <遊戲伺服器原始碼資料夾>  → 改寫 ops/ro-stack/dashboard/odin-wild-spawns.mjs
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const root = resolve(process.argv[2] ?? ''), files = d => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : p.endsWith('.txt') ? [p] : []; });
const db = new Map(); for (const part of readFileSync(join(root, 'db/re/mob_db.yml'), 'utf8').split(/\r?\n  - Id: /).slice(1)) { const get = k => part.match(new RegExp(`\\n    ${k}: (.+)`))?.[1].trim(); db.set(parseInt(part, 10), { size: get('Size') ?? 'Small', speed: Number(get('WalkSpeed') ?? 0), ai: get('Ai') ?? '06', boss: get('Class') === 'Boss' || Boolean(get('MvpExp')), race: get('Race') }); }
const maps = {}; for (const f of files(join(root, 'npc/re/mobs'))) { if (/champion/i.test(f)) continue; for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) { const m = line.match(/^([a-z0-9_@]+),[^\t]*\t(monster|boss_monster)\t[^\t]+\t(\d+),(\d+)/); if (m && m[2] === 'monster' && /_f(ild|ld)/.test(m[1])) (maps[m[1]] ??= {})[m[3]] = (maps[m[1]][m[3]] ?? 0) + Number(m[4]); } }
// 王、不會走的（植物、菇、陷阱）、慢到不動的不要；鳥蟲與大型怪只在湊不滿 3 種時補
const BIRDS = new Set([1004, 1005, 1009, 1011, 1035, 1042, 1111]), still = d => d.boss || d.speed <= 0 || d.speed >= 1000 || ['00', '06', '10', '24', '25', '27', '26'].includes(d.ai), used = {}, out = [];
for (const [map, list] of Object.entries(maps).sort(([a], [b]) => (a < b ? -1 : 1))) {
  const all = Object.entries(list).map(([id, n]) => ({ id: Number(id), n, ...db.get(Number(id)) })).filter(d => d.size && !still(d)).sort((a, b) => b.n - a.n || a.id - b.id), good = all.filter(d => d.size !== 'Large' && !BIRDS.has(d.id)), rest = all.filter(d => !good.includes(d)).sort((a, b) => (a.size === 'Large') - (b.size === 'Large') || b.n - a.n), top = [...good.slice(0, 4), ...rest.slice(0, Math.max(0, 3 - good.length))];
  if (!top.length) continue; for (const d of top) used[d.id] = d.speed; out.push(`  ${map}: [${top.map(d => d.id).join(', ')}],`);
}
writeFileSync('ops/ro-stack/dashboard/odin-wild-spawns.mjs', `// 自動產生（scripts/build-wild-spawns.mjs），不要手改。野外圖 → 當地最多的幾種地面怪（數量多的在前）；PACE＝走一格幾毫秒（原廠 WalkSpeed）
export const WILD = Object.freeze({\n${out.join('\n')}\n});
export const PACE = Object.freeze({ ${Object.entries(used).map(([k, v]) => `${k}: ${v}`).join(', ')} });\n`); console.log(out.length, '張圖', Object.keys(used).length, '種怪');
