// G8L-211：畫面增強的地圖清單拆成一張地圖一個檔。完整的 gfx-bake/manifest.json 留著當來源（烘焙、上線工具讀寫它），玩家不再下載它：
//   gfx-bake/index.<內容雜湊前 12 碼>.json：{ v, maps: { 地圖: '<場景>.<內容雜湊前 8 碼>' } }，一次遊戲只抓一次；gfx-bake/m/<場景>.<雜湊>.json：那張地圖自己的一筆。內容換了檔名就換，不會拿到舊的。
// 借用別張場景的地圖（prt_fild08a…）：只拿得到世界光影包（world）和貼圖包（tex）；兩個開關沒開時和沒有清單一樣，照原廠畫。
// 索引檔名帶雜湊：上線當下還開著舊頁的玩家照舊讀舊的那份（index.json，凍結不再改；它指到的 m/ 也留著），不會用舊程式讀到新格式。
// 改過 manifest.json 之後：node scripts/gen-gfx-bake-index.mjs --write（也會改 odin-gfx-glsl.mjs 的檔名，之後要重產打包檔）；--check 只核對。
import { createHash } from 'node:crypto'; import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'; import { join, resolve } from 'node:path'; import { pathToFileURL } from 'node:url';
const repo = resolve(import.meta.dirname, '..'), OUT = join(repo, 'public/ro/client/gfx-bake'), GLSL = join(repo, 'ops/ro-stack/dashboard/odin-gfx-glsl.mjs'), PIN = /(BAKE_INDEX = `\$\{BAKE_ROOT\}index\.)[0-9a-f]+(?=\.json`)/, INDEX = /^index\.[0-9a-f]{12}\.json$/;
const sha = text => createHash('sha256').update(text).digest('hex');
export const borrowed = entry => (entry.world || entry.tex ? { rect: entry.rect, ...(entry.world ? { world: { ...entry.world, scene: entry.world.scene ?? entry.scene } } : {}), ...(entry.tex ? { tex: entry.tex } : {}) } : null);

/** manifest（完整清單）＋ alias（地圖 → 它借用誰的場景）→ { index: 文字, files: Map(檔名 → 文字) } */
export function split(manifest, alias = {}) {
  const files = new Map(), maps = {}, add = (map, scene, entry) => { const text = JSON.stringify(entry), name = `${scene}.${sha(text).slice(0, 8)}`; files.set(`${name}.json`, text); maps[map] = name; };
  for (const [map, entry] of Object.entries(manifest.maps)) add(map, map, entry);
  const same = new Map(Object.keys(manifest.maps).filter(m => alias[m]).map(m => [alias[m], m])); // 包登記在借用者名下的（pvp_n_1-2 的場景是 job_hunter）：同一個場景的其他地圖也用它
  for (const [map, scene] of Object.entries(alias)) { const entry = maps[map] ? null : manifest.maps[scene] ?? manifest.maps[same.get(scene)], own = entry && borrowed(entry); if (own) add(map, scene, own); }
  return { index: JSON.stringify({ v: 1, maps: Object.fromEntries(Object.entries(maps).toSorted(([a], [b]) => (a < b ? -1 : 1))) }), files };
}
/** 原廠的別名表（.rsw 和 .gnd 都借同一張才算同一個場景） */
export const scenesOf = rows => Object.fromEntries(Object.entries(rows).flatMap(([from, to]) => { const m = /^(.+)\.rsw$/i.exec(from), t = /^(.+)\.rsw$/i.exec(to); return m && t && rows[`${m[1]}.gnd`] === `${t[1]}.gnd` ? [[m[1], t[1]]] : []; }));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const write = process.argv.includes('--write'), { payloadOf, RECORD_PATH } = await import('./lib/odin-rbl-assets.mjs'), { mapAlias } = JSON.parse(payloadOf(JSON.parse(readFileSync(join(repo, RECORD_PATH), 'utf8'))).scope), { index, files } = split(JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8')), scenesOf(mapAlias)), dir = join(OUT, 'm'), pin = sha(index).slice(0, 12), name = `index.${pin}.json`, old = new Set(Object.values(JSON.parse(readFileSync(join(OUT, 'index.json'), 'utf8')).maps).map(f => `${f}.json`)), code = readFileSync(GLSL, 'utf8');
  if (write) { mkdirSync(dir, { recursive: true }); for (const f of readdirSync(dir)) if (!files.has(f) && !old.has(f)) rmSync(join(dir, f)); for (const f of readdirSync(OUT)) if (INDEX.test(f)) rmSync(join(OUT, f)); for (const [f, text] of files) writeFileSync(join(dir, f), text); writeFileSync(join(OUT, name), index); writeFileSync(GLSL, code.replace(PIN, `$1${pin}`)); }
  const same = (f, text) => existsSync(f) && readFileSync(f, 'utf8') === text, bad = [...(same(join(OUT, name), index) && readdirSync(OUT).filter(f => INDEX.test(f)).length === 1 ? [] : [name]), ...[...files].filter(([f, text]) => !same(join(dir, f), text)).map(([f]) => f), ...(existsSync(dir) ? readdirSync(dir).filter(f => !files.has(f) && !old.has(f)) : []), ...(readFileSync(GLSL, 'utf8').includes(`${name}\``) ? [] : ['odin-gfx-glsl.mjs BAKE_INDEX'])];
  if (bad.length) { console.error('和 manifest.json 不一致，跑 --write：', bad.slice(0, 10)); process.exit(1); }
  console.log(`索引 ${index.length} bytes、${files.size} 個場景檔，全部一致（${pin}）`);
}
