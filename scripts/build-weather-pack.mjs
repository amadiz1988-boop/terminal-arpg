// G8L-211 全服氣象事件的私有素材：主播臉部圖集＋語音＋一份索引 → public/ro/client/weather/（不進公開庫）。檔名都帶內容雜湊，伺服器給一年快取（static-content.mjs hashedClientFile）。
// node scripts/build-weather-pack.mjs --voice "<語音資料夾或索引檔>" [--voice "<另一夾>"…] --anchors <主播資料夾> [--quiet <quiet.json>] [--talk <talk.json 的資料夾>] [--mobs <龍捲風捲的怪物拼圖 mobs.webp>]
// 記錄檔 docs/project-control/weather-live-v1-private-assets.json；索引檔名要和 odin-weather-live.mjs 的 PACK 一樣（測試比對）。
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import sharp from 'sharp';

const { values: o } = parseArgs({ options: { voice: { type: 'string', multiple: true }, anchors: { type: 'string' }, quiet: { type: 'string' }, talk: { type: 'string' }, mobs: { type: 'string' }, rel: { type: 'string', default: 'ro/client/weather' }, record: { type: 'string', default: 'weather-live-v1' }, only: { type: 'string', default: '' }, shared: { type: 'string' } } }); // --rel、--record、--only：同一套格式的另一包（飛空艇：ro/client/ship-voice、ship-voice-v1、代號開頭）
if (!o.voice?.length || !o.anchors) { console.error('缺 --voice 或 --anchors'); process.exit(2); }
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url))), REL = o.rel, OUT = join(ROOT, 'public', REL), files = [];
const json = p => JSON.parse(readFileSync(p, 'utf8')), sha = b => createHash('sha256').update(b).digest('hex');
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
// --shared <另一包的 record，例 weather-live-v1>：那一包已經有的檔不再放一份，索引直接指過去（../weather/…；頁面照索引的位置解析）
const other = o.shared ? json(join(ROOT, `docs/project-control/${o.shared}-private-assets.json`)) : null, theirs = new Map(other?.files.map(f => [f.sha256, posix.relative(REL, `${other.relativeRoot}/${f.path}`)]));
function put(name, ext, bytes) { const h = sha(bytes); if (theirs.has(h)) return theirs.get(h); const path = `${name}.${h.slice(0, 16)}.${ext}`; writeFileSync(join(OUT, path), bytes); files.push({ path, bytes: bytes.length, sha256: h }); return path; }
const talkDir = o.talk ?? join(o.anchors, 'talk'), talk = json(join(talkDir, 'talk.json')).anchors, quiet = json(o.quiet ?? join(o.anchors, 'talk/quiet.json')), dirs = o.voice.map(from => { const found = from.endsWith('.json') ? [basename(from)] : readdirSync(from).filter(f => f.endsWith('-voice-index.json')), dir = from.endsWith('.json') ? dirname(from) : from; if (found.length !== 1) throw new Error(`${from} 有 ${found.length} 份語音索引，請直接指定索引檔`); return { dir, index: json(join(dir, found[0])) }; }), index = dirs[0].index; // 第一夾是氣象，主播順序照它；其他夾（觀賞事件）的主播要是同一批
// 主播順序＝語音索引裡 voice_id 第一次出現的先後（odin-weather-news.mjs variantOf 同一條規則）
const order = [...new Set(index.lines.flatMap(l => l.variants.map(v => v.voice_id)))], people = json(join(o.anchors, 'anchors.json')).anchors;
// mini：圖集還沒到先放的小頭像（圖集左上那格臉，96 寬），直接寫在索引裡
const hosts = await Promise.all(order.map(async id => {
  const p = people.find(x => x.voice_id === id), t = talk[p.key];
  const file = join(talkDir, 'out/talk', t.img), mini = await sharp(file).extract({ left: 0, top: 0, width: t.face[0], height: t.face[1] }).resize(96).webp({ quality: 60 }).toBuffer();
  return { voice_id: id, name: p.name, color: p.color, img: put(`face-${p.key}`, 'webp', readFileSync(file)), mini: `data:image/webp;base64,${mini.toString('base64')}`, size: t.size, face: t.face, patch: t.patch };
}));
const lines = dirs.flatMap(({ dir, index: { lines } }) => lines.filter(l => new RegExp(o.only).test(l.id)).map(l => ({ id: l.id, text: l.text, variants: l.variants.filter(v => v.ready).map(v => {
  if (!order.includes(v.voice_id)) throw new Error(`沒有這位主播：${l.id} ${v.voice_id}`); const timing = json(join(dir, v.timing)); if (timing.text !== l.text || timing.starts.length !== [...l.text].length) throw new Error(`時間表對不上：${l.id} ${v.voice_id}`);
  return { voice_id: v.voice_id, audio: put(`${l.id}-${order.indexOf(v.voice_id) + 1}`, 'ogg', readFileSync(join(dir, v.audio))), starts: timing.starts, quiet: quiet[v.audio] ?? [], ready: true };
}) })));
if (o.mobs) put('mobs', 'webp', readFileSync(o.mobs)); // 檔名寫在 odin-weather-stage.mjs MOB_SHEET
const pack = put('pack', 'json', Buffer.from(JSON.stringify({ schema: 'weather-pack/1', hosts, lines })));
writeFileSync(join(ROOT, `docs/project-control/${o.record}-private-assets.json`), `${JSON.stringify({ schema: `${o.record.replace(/-v\d+$/, '')}-private-assets/1`, source: '主播臉部圖集與播報語音（使用者自有素材）；私有，不進公開 Git。語音正本：ghost-island-assets chore/weather-broadcast-voice',
  generators: ['scripts/build-weather-pack.mjs'], publicRoot: 'public', relativeRoot: REL, pack, totalBytes: files.reduce((n, f) => n + f.bytes, 0), files: files.sort((a, b) => (a.path < b.path ? -1 : 1)) }, null, 1)}\n`);
console.log(pack, files.length, '檔', files.reduce((n, f) => n + f.bytes, 0), 'bytes');
